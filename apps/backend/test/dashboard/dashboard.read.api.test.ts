import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../setup/app.js";
import { seedEvent, seedSession, seedVisitor } from "../setup/seed.js";

/*
 * `it.fails` marks a KNOWN BUG: the test states the correct behaviour, which the code does not
 * meet yet. Once a bug is fixed its test starts to "fail"; change `it.fails` to `it` then.
 */

const ENDPOINTS = ["visitors", "sessions", "pageViews", "visitorStatus", "busiestDays"] as const;
type Endpoint = (typeof ENDPOINTS)[number];

const RANGE = { from: "2026-03-01T00:00:00Z", to: "2026-03-08T00:00:00Z" };

let app: TestApp;
let websiteId: string;
let token: string;

const read = (
  endpoint: Endpoint,
  {
    site = websiteId,
    cookie = token as string | null,
    query = RANGE as Record<string, string>
  } = {}
) =>
  app.inject({
    method: "GET",
    url: `/api/v1/dashboard/websites/${site}/${endpoint}`,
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

describe("dashboard reads: access control", () => {
  describe.each(ENDPOINTS)("%s", (endpoint) => {
    // KNOWN BUG: routes are registered on `fastify`, so the auth hook never runs
    it.fails("returns 401 without a dashboard cookie", async () => {
      const response = await read(endpoint, { cookie: null });

      expect(response.statusCode).toBe(401);
    });

    // KNOWN BUG: same cause as above
    it.fails("returns 401 for an unknown dashboard token", async () => {
      const response = await read(endpoint, { cookie: "unknown_token" });

      expect(response.statusCode).toBe(401);
    });

    // KNOWN BUG: the URL's websiteId is never compared with the authenticated website
    it.fails("does not let an owner read another website", async () => {
      const other = await createWebsite(app);

      const response = await read(endpoint, { site: other.id });

      expect([401, 403, 404]).toContain(response.statusCode);
    });
  });
});

describe("dashboard reads: query validation", () => {
  describe.each(ENDPOINTS)("%s", (endpoint) => {
    it.each<[string, Record<string, string>]>([
      ["from is missing", { to: RANGE.to }],
      ["to is missing", { from: RANGE.from }],
      ["from is not a datetime", { ...RANGE, from: "yesterday" }],
      ["to is a date without a time", { ...RANGE, to: "2026-03-08" }],
      ["from has no offset", { ...RANGE, from: "2026-03-01T00:00:00" }]
    ])("returns 400 when %s", async (_, query) => {
      const response = await read(endpoint, { query });

      expect(response.statusCode).toBe(400);
    });

    // KNOWN BUG: websiteId is only validated as a string, so PostgreSQL rejects it with a 500
    it.fails("returns 400 for a websiteId that is not a UUID", async () => {
      const response = await read(endpoint, { site: "not-a-uuid" });

      expect(response.statusCode).toBe(400);
    });
  });
});

describe("GET visitors", () => {
  it("returns an empty list when there is no data", async () => {
    const response = await read("visitors");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it("counts each visitor once per day, ordered by date", async () => {
    const returning = await seedVisitor(app, websiteId);
    await seedSession(app, websiteId, "2026-03-03T09:00:00Z", returning);
    await seedSession(app, websiteId, "2026-03-02T09:00:00Z", returning);
    await seedSession(app, websiteId, "2026-03-02T15:00:00Z", returning);
    await seedSession(app, websiteId, "2026-03-02T16:00:00Z");

    const response = await read("visitors");

    expect(response.json()).toEqual([
      { date: "2026-03-02", visitors: 2 },
      { date: "2026-03-03", visitors: 1 }
    ]);
  });
});

describe("GET sessions", () => {
  it("returns an empty list when there is no data", async () => {
    const response = await read("sessions");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it("counts every session, ordered by date", async () => {
    const visitor = await seedVisitor(app, websiteId);
    await seedSession(app, websiteId, "2026-03-03T09:00:00Z", visitor);
    await seedSession(app, websiteId, "2026-03-02T09:00:00Z", visitor);
    await seedSession(app, websiteId, "2026-03-02T15:00:00Z", visitor);

    const response = await read("sessions");

    expect(response.json()).toEqual([
      { date: "2026-03-02", sessions: 2 },
      { date: "2026-03-03", sessions: 1 }
    ]);
  });
});

describe.each(["visitors", "sessions"] as const)("GET %s: range and timezone", (endpoint) => {
  it("includes `from`, excludes `to` and ignores other websites", async () => {
    const other = await createWebsite(app);
    await seedSession(app, websiteId, "2026-02-28T23:59:59Z");
    await seedSession(app, websiteId, RANGE.from);
    await seedSession(app, websiteId, RANGE.to);
    await seedSession(app, other.id);

    const response = await read(endpoint);

    expect(response.json()).toEqual([{ date: "2026-03-01", [endpoint]: 1 }]);
  });

  it("groups by the date in the website's timezone", async () => {
    const manila = await createWebsite(app, { timezone: "Asia/Manila" });
    // 20:00 UTC on March 2 is 04:00 on March 3 in Manila
    await seedSession(app, manila.id, "2026-03-02T20:00:00Z");

    const response = await read(endpoint, { site: manila.id, cookie: manila.dashboardAccessToken });

    expect(response.json()).toEqual([{ date: "2026-03-03", [endpoint]: 1 }]);
  });

  it("accepts a range written with a UTC offset", async () => {
    await seedSession(app, websiteId, "2026-03-01T17:00:00Z");

    const response = await read(endpoint, {
      query: { from: "2026-03-02T00:00:00+08:00", to: "2026-03-03T00:00:00+08:00" }
    });

    expect(response.json()).toEqual([{ date: "2026-03-01", [endpoint]: 1 }]);
  });
});

describe("GET pageViews", () => {
  const view = async (url: string, times = 1, extra: Parameters<typeof seedEvent>[3] = {}) => {
    const sessionId = await seedSession(app, websiteId);
    for (let i = 0; i < times; i++) await seedEvent(app, websiteId, sessionId, { url, ...extra });
  };

  // KNOWN BUG (all of these): the query orders by `views`, a column that does not exist
  it.fails("returns an empty list when there is no data", async () => {
    const response = await read("pageViews");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it.fails("merges query strings and hashes and orders by view count", async () => {
    await view("https://example.com/pricing?ref=a");
    await view("https://example.com/pricing#plans");
    await view("https://example.com/about");

    const response = await read("pageViews");

    expect(response.json()).toEqual([
      { page: "https://example.com/pricing", viewCount: 2 },
      { page: "https://example.com/about", viewCount: 1 }
    ]);
  });

  it.fails("counts only page_view events inside the range", async () => {
    await view("https://example.com/in");
    await view("https://example.com/custom", 1, { eventName: "signup" });
    await view("https://example.com/late", 1, { occurredAt: RANGE.to });

    const response = await read("pageViews");

    expect(response.json()).toEqual([{ page: "https://example.com/in", viewCount: 1 }]);
  });

  it.fails("returns at most 10 pages", async () => {
    for (let i = 1; i <= 11; i++) await view(`https://example.com/${i}`, i);

    const response = await read("pageViews");

    expect(response.json()).toHaveLength(10);
    expect(response.json()[0]).toEqual({ page: "https://example.com/11", viewCount: 11 });
  });
});

describe("GET visitorStatus", () => {
  // KNOWN BUG (all of these): the query joins on `e.website_d` and `e.visitor_id`, neither of
  // which exists on `events`. Visitors have to be reached through `sessions`.
  it.fails("returns zero counts when there is no data", async () => {
    const response = await read("visitorStatus");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([{ newVisitorCount: 0, returningVisitorCount: 0 }]);
  });

  it.fails("splits active visitors into new and returning", async () => {
    const old = await seedVisitor(app, websiteId, "2026-01-01T00:00:00Z");
    const fresh = await seedVisitor(app, websiteId, RANGE.from);
    for (const visitor of [old, fresh]) {
      const sessionId = await seedSession(app, websiteId, "2026-03-02T10:00:00Z", visitor);
      await seedEvent(app, websiteId, sessionId);
      await seedEvent(app, websiteId, sessionId);
    }

    const response = await read("visitorStatus");

    expect(response.json()).toEqual([{ newVisitorCount: 1, returningVisitorCount: 1 }]);
  });
});

describe("GET busiestDays", () => {
  it("returns an empty list when there is no data", async () => {
    const response = await read("busiestDays");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it("counts distinct sessions per ISO weekday and hour, in order", async () => {
    const first = await seedSession(app, websiteId);
    const second = await seedSession(app, websiteId);
    // March 2 2026 is a Monday, March 7 a Saturday
    await seedEvent(app, websiteId, first, { occurredAt: "2026-03-07T08:00:00Z" });
    await seedEvent(app, websiteId, first, { occurredAt: "2026-03-02T10:05:00Z" });
    await seedEvent(app, websiteId, first, { occurredAt: "2026-03-02T10:30:00Z" });
    await seedEvent(app, websiteId, second, {
      eventName: "signup",
      occurredAt: "2026-03-02T10:45:00Z"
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
    await seedEvent(app, manila.id, sessionId, { occurredAt: "2026-03-02T20:00:00Z" });

    const response = await read("busiestDays", {
      site: manila.id,
      cookie: manila.dashboardAccessToken
    });

    expect(response.json()).toEqual([{ weekday: 2, hour: 4, sessions: 1 }]);
  });

  it("includes `from`, excludes `to` and ignores other websites", async () => {
    const other = await createWebsite(app);
    const own = await seedSession(app, websiteId);
    const foreign = await seedSession(app, other.id);
    await seedEvent(app, websiteId, own, { occurredAt: RANGE.from });
    await seedEvent(app, websiteId, own, { occurredAt: RANGE.to });
    await seedEvent(app, other.id, foreign);
    await seedEvent(app, websiteId, own, { occurredAt: "2026-02-28T23:59:59Z" });

    const response = await read("busiestDays");

    // March 1 2026 is a Sunday
    expect(response.json()).toEqual([{ weekday: 7, hour: 0, sessions: 1 }]);
  });
});
