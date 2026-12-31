import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../../../setup/app.js";
import { seedEvent, seedSession } from "../../../setup/seed.js";
import { at, daysAgo } from "../../../setup/dates.js";

const PLAN = { path: ["plan"], dataType: "string" };
const PRICE = { path: ["price"], dataType: "number" };

let app: TestApp;
let websiteId: string;
let token: string;
let sessionId: string;

const signup = (properties: object, occurredAt = at(1, "10:00:00")) =>
  seedEvent(app, websiteId, sessionId, { eventName: "signup", occurredAt, properties });

const catalog = async (path: string[], dataType: string) => {
  await app.pg.query(
    `INSERT INTO property_paths (website_id, event_name, path, data_type)
     VALUES ($1, 'signup', $2, $3)`,
    [websiteId, path, dataType]
  );
};

const query = (body: object = {}, cookie: string | null = token) =>
  app.inject({
    method: "POST",
    url: "/api/v1/dashboard/websites/query",
    headers: cookie === null ? {} : { cookie: `dashboard_token=${cookie}` },
    payload: {
      eventName: "signup",
      metric: "event_count",
      from: at(0),
      to: at(7),
      ...body
    }
  });

beforeAll(async () => {
  app = await buildTestApp();
});

beforeEach(async () => {
  await resetDB(app);
  const website = await createWebsite(app);
  websiteId = website.id;
  token = website.dashboardAccessToken;
  sessionId = await seedSession(app, websiteId);
});

afterAll(() => app.close());

describe("POST dashboard query", () => {
  it.each([
    ["from is more than a year ago", { from: daysAgo(367) }],
    ["from is later than to", { from: at(8) }]
  ])("returns 400 when %s", async (_, range) => {
    expect((await query(range)).statusCode).toBe(400);
  });

  it("counts one event of the token's website inside the range", async () => {
    await signup({});
    await signup({}, at(7));
    await seedEvent(app, websiteId, sessionId);
    const other = await createWebsite(app);

    expect((await query()).json()).toEqual({ data: [{ dimensions: [], value: 1 }] });
    expect((await query({}, other.dashboardAccessToken)).json()).toEqual({
      data: [{ dimensions: [], value: 0 }]
    });
  });

  it("groups by the selected dimensions, keeping their types", async () => {
    await catalog(["plan"], "string");
    await catalog(["price"], "number");
    await signup({ plan: "pro", price: 10 });
    await signup({ plan: "pro", price: 10 });
    await signup({ plan: "free", price: "10" });

    const response = await query({ dimensions: [PLAN, PRICE] });

    expect(response.json()).toEqual({
      data: [
        { dimensions: ["pro", 10], value: 2 },
        { dimensions: ["free", null], value: 1 }
      ]
    });
  });

  it("tells a nested key apart from a key containing a dot", async () => {
    await catalog(["user.plan"], "string");
    await signup({ "user.plan": "pro", user: { plan: "free" } });

    const dotted = await query({ dimensions: [{ path: ["user.plan"], dataType: "string" }] });
    const nested = await query({ dimensions: [{ path: ["user", "plan"], dataType: "string" }] });

    expect(dotted.json()).toEqual({ data: [{ dimensions: ["pro"], value: 1 }] });
    expect(nested.statusCode).toBe(400);
  });

  it("treats a property key that looks like SQL as a plain key", async () => {
    const key = "x'); DROP TABLE events; --";
    await catalog([key], "string");
    await signup({ [key]: "safe" });

    const response = await query({ dimensions: [{ path: [key], dataType: "string" }] });

    expect(response.json()).toEqual({ data: [{ dimensions: ["safe"], value: 1 }] });
  });

  it.each([
    ["an unknown metric", { metric: "COUNT(*)" }],
    ["a property that is not cataloged", { dimensions: [PLAN] }],
    ["no date range", { from: undefined }]
  ])("returns 400 for %s", async (_, body) => {
    expect((await query(body)).statusCode).toBe(400);
  });

  it("returns 401 without a dashboard cookie", async () => {
    expect((await query({}, null)).statusCode).toBe(401);
  });

  it("lists the available metrics", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/metrics" });

    expect(response.json()).toEqual({ data: [{ id: "event_count", label: "Event count" }] });
  });
});
