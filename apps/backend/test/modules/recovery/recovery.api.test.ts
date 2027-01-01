import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError } from "../../../src/errors/domain.errors.js";
import { buildTestApp, createWebsite, resetDB, type TestApp } from "../../setup/app.js";

const BASE = "/api/v1/websites/recovery";

const { lookupTxt } = vi.hoisted(() => ({ lookupTxt: vi.fn() }));

// no test reaches real DNS
vi.mock("../../../src/modules/website/website.dns.js", () => ({ lookupTxt }));

let app: TestApp;
let website: Awaited<ReturnType<typeof createWebsite>>;

// limits are per IP and last for the whole file, so each request gets its own address
let requests = 0;
const post = (url: string, payload: object, remoteAddress = `10.0.${++requests}.1`) =>
  app.inject({ method: "POST", url, payload, remoteAddress });

const recoverToken = (recoveryKey: string, domain = website.domain, ip?: string) =>
  post(`${BASE}/token`, { domain, recoveryKey }, ip);
const start = (domain = website.domain, ip?: string) => post(BASE, { domain }, ip);
const verify = (requestSecret: string, ip?: string) =>
  post(`${BASE}/verify`, { requestSecret }, ip);

const signIn = async (dashboardToken: string) =>
  (await post("/api/v1/dashboard/access", { dashboardToken })).statusCode;

const challengeCount = async () => {
  const { rows } = await app.pg.query("SELECT count(*)::int AS n FROM website_recovery_challenges");
  return rows[0].n as number;
};

beforeAll(async () => {
  app = await buildTestApp();
});

beforeEach(async () => {
  lookupTxt.mockReset().mockResolvedValue([]);
  await resetDB(app);
  website = await createWebsite(app);
});

afterAll(() => app.close());

describe(`POST ${BASE}/token`, () => {
  it("replaces the dashboard token and keeps the recovery key", async () => {
    const first = await recoverToken(website.recoveryKey);

    expect(first.statusCode).toBe(200);
    const { dashboardAccessToken } = first.json();
    expect(await signIn(dashboardAccessToken)).toBe(204);
    expect(await signIn(website.dashboardAccessToken)).toBe(401);
    expect((await recoverToken(website.recoveryKey)).statusCode).toBe(200);
  });

  it("signs out a session that holds the old token", async () => {
    await recoverToken(website.recoveryKey);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/dashboard/websites/paths",
      headers: { cookie: `dashboard_token=${website.dashboardAccessToken}` }
    });

    expect(response.statusCode).toBe(401);
  });

  it("gives the same answer for a wrong key and an unknown domain", async () => {
    const other = await createWebsite(app);

    const wrongKey = await recoverToken(other.recoveryKey);
    const unknownDomain = await recoverToken(website.recoveryKey, "unknown.example.com");

    expect(wrongKey.statusCode).toBe(401);
    expect(unknownDomain.json()).toEqual(wrongKey.json());
    expect(await signIn(website.dashboardAccessToken)).toBe(204);
  });

  it("accepts the domain with www and capitals", async () => {
    const response = await recoverToken(website.recoveryKey, `WWW.${website.domain}`);

    expect(response.statusCode).toBe(200);
  });

  it("allows 5 attempts in 15 minutes per IP", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await recoverToken("wrong", website.domain, "192.0.2.1")).statusCode).toBe(401);
    }

    expect((await recoverToken("wrong", website.domain, "192.0.2.1")).statusCode).toBe(429);
  });
});

describe(`POST ${BASE}`, () => {
  it("returns a secret and a DNS record, storing only hashes and changing nothing", async () => {
    const response = await start();

    expect(response.statusCode).toBe(201);
    const { requestSecret, verification } = response.json();
    expect(verification).toMatchObject({
      recordType: "TXT",
      recordName: `_doem-recovery.${website.domain}`
    });
    expect(requestSecret).not.toBe(verification.recordValue);
    const { rows } = await app.pg.query("SELECT * FROM website_recovery_challenges");
    expect(Object.values(rows[0])).not.toContain(requestSecret);
    expect(Object.values(rows[0])).not.toContain(verification.recordValue);
    expect(await signIn(website.dashboardAccessToken)).toBe(204);
  });

  it("returns 404 for an unregistered domain", async () => {
    expect((await start("unknown.example.com")).statusCode).toBe(404);
  });

  it("allows 5 requests an hour per IP", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await start(website.domain, "192.0.2.2")).statusCode).toBe(201);
    }

    expect((await start(website.domain, "192.0.2.2")).statusCode).toBe(429);
  });
});

describe(`POST ${BASE}/verify`, () => {
  it("stays pending until the record is published", async () => {
    const { requestSecret, expiresAt, verification } = (await start()).json();

    const response = await verify(requestSecret);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "pending",
      domain: website.domain,
      recordName: verification.recordName,
      expiresAt
    });
    expect(lookupTxt).toHaveBeenCalledWith(verification.recordName);
  });

  it("replaces both credentials once the record is published", async () => {
    const { requestSecret, verification } = (await start()).json();
    lookupTxt.mockResolvedValue(["left-over", verification.recordValue]);

    const response = await verify(requestSecret);

    expect(response.json()).toMatchObject({ status: "recovered", websiteId: website.id });
    const { dashboardAccessToken, recoveryKey } = response.json();
    expect(await signIn(dashboardAccessToken)).toBe(204);
    expect(await signIn(website.dashboardAccessToken)).toBe(401);
    expect((await recoverToken(website.recoveryKey)).statusCode).toBe(401);
    expect((await recoverToken(recoveryKey)).statusCode).toBe(200);
  });

  it("does not let someone else use the published record", async () => {
    const owner = (await start()).json();
    const stranger = (await start()).json();
    lookupTxt.mockResolvedValue([owner.verification.recordValue]);

    expect((await verify(stranger.requestSecret)).json().status).toBe("pending");
    expect((await verify(owner.verification.recordValue)).statusCode).toBe(404);
    expect((await verify(owner.requestSecret)).json().status).toBe("recovered");
    // every open request of the website ends with it
    expect((await verify(stranger.requestSecret)).statusCode).toBe(404);
    expect((await verify(owner.requestSecret)).statusCode).toBe(404);
    expect(await challengeCount()).toBe(0);
  });

  it("recovers once when the same request is verified twice at the same time", async () => {
    const { requestSecret, verification } = (await start()).json();
    lookupTxt.mockResolvedValue([verification.recordValue]);

    const responses = await Promise.all([verify(requestSecret), verify(requestSecret)]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 404]);
  });

  it("rejects an expired request, which the next one deletes", async () => {
    const { requestSecret, verification } = (await start()).json();
    await app.pg.query("UPDATE website_recovery_challenges SET expires_at = now()");
    lookupTxt.mockResolvedValue([verification.recordValue]);

    expect((await verify(requestSecret)).statusCode).toBe(404);
    await start();
    expect(await challengeCount()).toBe(1);
  });

  it("returns 503 when DNS cannot be queried", async () => {
    const { requestSecret } = (await start()).json();
    lookupTxt.mockRejectedValue(new ServiceUnavailableError("DNS is down"));

    expect((await verify(requestSecret)).statusCode).toBe(503);
  });

  it("allows 5 attempts a minute per IP", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await verify("unknown", "192.0.2.3")).statusCode).toBe(404);
    }

    expect((await verify("unknown", "192.0.2.3")).statusCode).toBe(429);
  });
});
