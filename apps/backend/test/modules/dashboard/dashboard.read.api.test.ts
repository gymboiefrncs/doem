import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../../setup/app.js";
import { seedEvent, seedSession, seedVisitor } from "../../setup/seed.js";
import { at, date, daysAgo } from "../../setup/dates.js";

const ENDPOINTS = ["visitors", "sessions", "pageViews", "visitorStatus", "busiestDays"] as const;
type Endpoint = (typeof ENDPOINTS)[number];

const RANGE = { from: at(0), to: at(7) };

let app: TestApp;
let websiteId: string;
let token: string;

const read = (
  endpoint: Endpoint,
  { cookie = token as string | null, query = RANGE as Record<string, string> } = {}
) =>
  app.inject({
    method: "GET",
    url: `/api/v1/dashboard/websites/${endpoint}`,
    query,
    headers: cookie === null ? {} : { cookie: `dashboard_token=${cookie}` }
  });

beforeAll(async () => {
  app = await buildTestApp();
});

beforeEach(async () => {
  await resetDB(app);
  const website = await createWebsite(app);
  websiteId = website.id;
  token = website.dashboardAccessToken;
});

afterAll(() => app.close());

describe("dashboard reads: route guards", () => {
  // each route is registered separately, so each one is checked
  describe.each(ENDPOINTS)("%s", (endpoint) => {
    it("returns 401 without a dashboard cookie", async () => {
      const response = await read(endpoint, { cookie: null });

      expect(response.statusCode).toBe(401);
    });

    it("returns 400 without a date range", async () => {
      const response = await read(endpoint, { query: {} });

      expect(response.statusCode).toBe(400);
    });
  });

  it("returns 401 for an unknown dashboard token", async () => {
    const response = await read("visitors", { cookie: "unknown_token" });

    expect(response.statusCode).toBe(401);
  });

  it.each<[string, Record<string, string>]>([
    ["from is missing", { to: RANGE.to }],
    ["to is missing", { from: RANGE.from }],
    ["from has no offset", { ...RANGE, from: `${date(0)}T00:00:00` }],
    ["from is more than a year ago", { ...RANGE, from: daysAgo(367) }],
    ["from is later than to", { from: RANGE.to, to: RANGE.from }]
  ])("returns 400 when %s", async (_, query) => {
    const response = await read("visitors", { query });

    expect(response.statusCode).toBe(400);
  });
});

describe("dashboard reads: range limit", () => {
  it("accepts a range starting 365 days ago", async () => {
    const response = await read("visitors", {
      query: { ...RANGE, from: daysAgo(365) }
    });

    expect(response.statusCode).toBe(200);
  });
});

describe("dashboard reads: slow queries", () => {
  it("returns 504 when a statement runs past the database timeout", async () => {
    const blocker = await app.pg.connect();

    try {
      // the read has to wait for this lock, so the database cancels it
      await blocker.query("BEGIN");
      await blocker.query("LOCK TABLE sessions IN ACCESS EXCLUSIVE MODE");

      const response = await read("visitors");

      expect(response.statusCode).toBe(504);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  }, 15000);
});

describe("GET visitors", () => {
  it("counts each visitor once per day, ordered by date", async () => {
    const returning = await seedVisitor(app, websiteId);
    await seedSession(app, websiteId, at(2, "09:00:00"), returning);
    await seedSession(app, websiteId, at(1, "09:00:00"), returning);
    await seedSession(app, websiteId, at(1, "15:00:00"), returning);
    await seedSession(app, websiteId, at(1, "16:00:00"));

    const response = await read("visitors");

    expect(response.json()).toEqual([
      { date: date(1), visitors: 2 },
      { date: date(2), visitors: 1 }
    ]);
  });
});

describe("GET sessions", () => {
  it("counts every session, ordered by date", async () => {
    const visitor = await seedVisitor(app, websiteId);
    await seedSession(app, websiteId, at(2, "09:00:00"), visitor);
    await seedSession(app, websiteId, at(1, "09:00:00"), visitor);
    await seedSession(app, websiteId, at(1, "15:00:00"), visitor);

    const response = await read("sessions");

    expect(response.json()).toEqual([
      { date: date(1), sessions: 2 },
      { date: date(2), sessions: 1 }
    ]);
  });
});

describe.each(["visitors", "sessions"] as const)("GET %s: range and timezone", (endpoint) => {
  it("includes `from`, excludes `to` and ignores other websites", async () => {
    const other = await createWebsite(app);
    await seedSession(app, websiteId, at(-1, "23:59:59"));
    await seedSession(app, websiteId, RANGE.from);
    await seedSession(app, websiteId, RANGE.to);
    await seedSession(app, other.id);

    const response = await read(endpoint);

    expect(response.json()).toEqual([{ date: date(0), [endpoint]: 1 }]);
  });

  it("groups by the date in the website's timezone", async () => {
    const manila = await createWebsite(app, { timezone: "Asia/Manila" });
    // 20:00 UTC on Monday is 04:00 on Tuesday in Manila
    await seedSession(app, manila.id, at(1, "20:00:00"));

    const response = await read(endpoint, { cookie: manila.dashboardAccessToken });

    expect(response.json()).toEqual([{ date: date(2), [endpoint]: 1 }]);
  });
});

describe("GET pageViews", () => {
  const view = async (url: string, times = 1, extra: Parameters<typeof seedEvent>[3] = {}) => {
    const sessionId = await seedSession(app, websiteId);
    for (let i = 0; i < times; i++) await seedEvent(app, websiteId, sessionId, { url, ...extra });
  };

  it("merges query strings and hashes and orders by view count", async () => {
    await view("https://example.com/pricing?ref=a");
    await view("https://example.com/pricing#plans");
    await view("https://example.com/about");

    const response = await read("pageViews");

    expect(response.json()).toEqual([
      { page: "https://example.com/pricing", viewCount: 2 },
      { page: "https://example.com/about", viewCount: 1 }
    ]);
  });

  it("counts only page_view events inside the range, for this website", async () => {
    const other = await createWebsite(app);
    const foreign = await seedSession(app, other.id);
    await seedEvent(app, other.id, foreign, { url: "https://other.com/" });
    await view("https://example.com/in");
    await view("https://example.com/custom", 1, { eventName: "signup" });
    await view("https://example.com/late", 1, { occurredAt: RANGE.to });

    const response = await read("pageViews");

    expect(response.json()).toEqual([{ page: "https://example.com/in", viewCount: 1 }]);
  });

  it("returns at most 10 pages", async () => {
    for (let i = 1; i <= 11; i++) await view(`https://example.com/${i}`, i);

    const response = await read("pageViews");

    expect(response.json()).toHaveLength(10);
    expect(response.json()[0]).toEqual({ page: "https://example.com/11", viewCount: 11 });
  });
});

describe("GET visitorStatus", () => {
  it("splits this website's active visitors into new and returning", async () => {
    const other = await createWebsite(app);
    const foreign = await seedSession(app, other.id);
    await seedEvent(app, other.id, foreign);
    const old = await seedVisitor(app, websiteId, at(-59));
    const fresh = await seedVisitor(app, websiteId, RANGE.from);
    for (const visitor of [old, fresh]) {
      const sessionId = await seedSession(app, websiteId, at(1, "10:00:00"), visitor);
      await seedEvent(app, websiteId, sessionId);
      await seedEvent(app, websiteId, sessionId);
    }

    const response = await read("visitorStatus");

    expect(response.json()).toEqual([{ newVisitorCount: 1, returningVisitorCount: 1 }]);
  });
});

describe("GET busiestDays", () => {
  it("counts distinct sessions per ISO weekday and hour, in order", async () => {
    const first = await seedSession(app, websiteId);
    const second = await seedSession(app, websiteId);
    // day 1 is a Monday, day 6 a Saturday
    await seedEvent(app, websiteId, first, { occurredAt: at(6, "08:00:00") });
    await seedEvent(app, websiteId, first, { occurredAt: at(1, "10:05:00") });
    await seedEvent(app, websiteId, first, { occurredAt: at(1, "10:30:00") });
    await seedEvent(app, websiteId, second, {
      eventName: "signup",
      occurredAt: at(1, "10:45:00")
    });

    const response = await read("busiestDays");

    expect(response.json()).toEqual([
      { weekday: 1, hour: 10, sessions: 2 },
      { weekday: 6, hour: 8, sessions: 1 }
    ]);
  });

  it("uses the website's timezone", async () => {
    const manila = await createWebsite(app, { timezone: "Asia/Manila" });
    const sessionId = await seedSession(app, manila.id);
    await seedEvent(app, manila.id, sessionId, { occurredAt: at(1, "20:00:00") });

    const response = await read("busiestDays", { cookie: manila.dashboardAccessToken });

    expect(response.json()).toEqual([{ weekday: 2, hour: 4, sessions: 1 }]);
  });

  it("includes `from`, excludes `to` and ignores other websites", async () => {
    const other = await createWebsite(app);
    const own = await seedSession(app, websiteId);
    const foreign = await seedSession(app, other.id);
    await seedEvent(app, websiteId, own, { occurredAt: RANGE.from });
    await seedEvent(app, websiteId, own, { occurredAt: RANGE.to });
    await seedEvent(app, other.id, foreign);
    await seedEvent(app, websiteId, own, { occurredAt: at(-1, "23:59:59") });

    const response = await read("busiestDays");

    // day 0 is a Sunday
    expect(response.json()).toEqual([{ weekday: 7, hour: 0, sessions: 1 }]);
  });
});
