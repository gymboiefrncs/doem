import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../../setup/app.js";

const BASE = "/api/v1/dashboard/websites";
const READS = [
  "visitors",
  "sessions",
  "referrer",
  "pageViews",
  "visitorStatus",
  "busiestDays",
  "paths"
];
const RANGE = { from: "2026-03-01T00:00:00Z", to: "2026-03-08T00:00:00Z" };
const QUERY = { eventName: "page_view", metric: "event_count", ...RANGE };

let app: TestApp;
let cookie: string;

// limits are counted per IP and last for the whole file, so each test uses its own address
const read = (route: string, ip: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: "GET",
    url: `${BASE}/${route}`,
    query: RANGE,
    headers,
    remoteAddress: ip
  });

const query = (ip: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: `${BASE}/query`,
    payload: QUERY,
    headers,
    remoteAddress: ip
  });

const repeat = async (times: number, send: (index: number) => ReturnType<typeof read>) => {
  const statuses = new Set<number>();
  for (let index = 0; index < times; index++) statuses.add((await send(index)).statusCode);
  return [...statuses];
};

beforeAll(async () => {
  // the dates below are fixed, and ranges may only go back one year from "now"
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-10T00:00:00Z") });
  app = await buildTestApp();
  await resetDB(app);
  const website = await createWebsite(app);
  cookie = `dashboard_token=${website.dashboardAccessToken}`;
});

afterAll(async () => {
  vi.useRealTimers();
  await app.close();
});

describe("dashboard rate limits", () => {
  it("allows 120 reads a minute, shared by all GET routes", async () => {
    const ip = "10.0.0.1";

    const allowed = await repeat(120, (i) => read(READS[i % READS.length]!, ip, { cookie }));
    expect(allowed).toEqual([200]);

    for (const route of READS) {
      const response = await read(route, ip, { cookie });
      expect(response.statusCode).toBe(429);
      expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    }

    // the query endpoint and other IPs have their own allowance
    expect((await query(ip, { cookie })).statusCode).toBe(200);
    expect((await read("visitors", "10.0.0.2", { cookie })).statusCode).toBe(200);
  });

  it("allows 30 queries a minute, counted apart from reads", async () => {
    const ip = "10.0.1.1";

    expect(await repeat(30, () => query(ip, { cookie }))).toEqual([200]);
    expect((await query(ip, { cookie })).statusCode).toBe(429);

    expect((await read("visitors", ip, { cookie })).statusCode).toBe(200);
    expect((await query("10.0.1.2", { cookie })).statusCode).toBe(200);
  });

  it("counts reads that fail authentication", async () => {
    const ip = "10.0.2.1";

    expect(await repeat(120, () => read("visitors", ip))).toEqual([401]);
    expect((await read("visitors", ip)).statusCode).toBe(429);
  });

  it("counts queries that fail authentication", async () => {
    const ip = "10.0.3.1";

    expect(await repeat(30, () => query(ip))).toEqual([401]);
    expect((await query(ip)).statusCode).toBe(429);
  });
});
