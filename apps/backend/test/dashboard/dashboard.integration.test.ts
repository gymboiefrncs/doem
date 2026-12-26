import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dashboardRepository } from "../../src/modules/dashboard/dashboard.repository.js";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../setup/app.js";
import { seedEvent, seedSession } from "../setup/seed.js";

// The referrer report has no route yet, so it is tested through the repository.
describe("top referrers (repository + real database)", () => {
  const FROM = "2026-03-01T00:00:00Z";
  const TO = "2026-03-08T00:00:00Z";

  let app: TestApp;
  let websiteId: string;
  let sessionId: string;

  const view = (referrer: string | null, extra: Parameters<typeof seedEvent>[3] = {}) =>
    seedEvent(app, websiteId, sessionId, { referrer, ...extra });
  const top = () => dashboardRepository(app.pg).findPageCountTopReferrer(websiteId, FROM, TO);

  beforeAll(async () => {
    app = await buildTestApp();
  });
  beforeEach(async () => {
    await resetDB(app);
    websiteId = (await createWebsite(app, { domain: "mysite.com" })).id;
    sessionId = await seedSession(app, websiteId);
  });
  afterAll(() => app.close());

  it("returns an empty list when there is no data", async () => {
    expect(await top()).toEqual([]);
  });

  it("groups by host, ignoring `www.`, port, path and query", async () => {
    await view("https://www.google.com/search?q=doem");
    await view("http://google.com:80/");
    await view("https://news.example.org/item#1");

    expect(await top()).toEqual([
      { referrer: "google.com", viewCount: 2 },
      { referrer: "news.example.org", viewCount: 1 }
    ]);
  });

  it("reports direct visits as a null referrer", async () => {
    await view(null);
    await view("");

    expect(await top()).toEqual([{ referrer: null, viewCount: 2 }]);
  });

  it("leaves out referrals from the website itself", async () => {
    await view("https://mysite.com/a");
    await view("https://www.mysite.com/b");

    expect(await top()).toEqual([]);
  });

  it("counts only page_view events inside the range", async () => {
    await view("https://a.com", { occurredAt: FROM });
    await view("https://b.com", { occurredAt: TO });
    await view("https://c.com", { eventName: "signup" });

    expect(await top()).toEqual([{ referrer: "a.com", viewCount: 1 }]);
  });

  it("returns the 10 referrers with the most views", async () => {
    for (let i = 1; i <= 11; i++) {
      for (let n = 0; n < i; n++) await view(`https://site${i}.com`);
    }

    const rows = await top();

    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({ referrer: "site11.com", viewCount: 11 });
    expect(rows.map((row) => row.referrer)).not.toContain("site1.com");
  });

  // KNOWN BUG: `\.` in the JS template string reaches SQL as `.`, so `^www.` matches any character
  it.fails("keeps hosts that only start with `www`", async () => {
    await view("https://www2.example.org/");

    expect(await top()).toEqual([{ referrer: "www2.example.org", viewCount: 1 }]);
  });
});
