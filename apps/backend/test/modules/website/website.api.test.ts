import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTestApp, countRows, resetDB, type TestApp } from "../../setup/app.js";
import { buildWebsiteInput } from "../../setup/factories.js";
import { ServiceUnavailableError } from "../../../src/errors/domain.errors.js";

const ENDPOINT = "/api/v1/websites";

const { lookupTxt } = vi.hoisted(() => ({ lookupTxt: vi.fn() }));

// no test reaches real DNS
vi.mock("../../../src/modules/website/website.dns.js", () => ({ lookupTxt }));

describe(`POST ${ENDPOINT}`, () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await buildTestApp();
  });

  beforeEach(async () => {
    lookupTxt.mockReset().mockResolvedValue([]);
    await resetDB(app);
  });

  afterAll(() => app.close());

  let requests = 0;
  const post = (url: string, payload: object, remoteAddress = `10.0.0.${++requests}`) =>
    app.inject({ method: "POST", url, payload, remoteAddress });
  const register = (payload: object) => post(ENDPOINT, payload);
  const verify = (dashboardToken: string, ip?: string) =>
    post(`${ENDPOINT}/verify`, { dashboardToken }, ip);

  describe("201: registered", () => {
    it("returns the website with its one-time secrets", async () => {
      const input = buildWebsiteInput();

      const response = await register(input);

      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        ...input,
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        dashboardAccessToken: expect.any(String),
        recoveryKey: expect.any(String),
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
        verification: {
          recordType: "TXT",
          recordName: "_doem-verification.example.com",
          recordValue: expect.any(String)
        }
      });
      // not a website until it is verified
      expect(await countRows(app, "websites")).toBe(0);
    });

    it("returns only the documented fields, never the stored hashes", async () => {
      const response = await register(buildWebsiteInput());

      expect(Object.keys(response.json()).sort()).toEqual([
        "createdAt",
        "dashboardAccessToken",
        "domain",
        "expiresAt",
        "id",
        "name",
        "recoveryKey",
        "timezone",
        "verification"
      ]);
    });

    it.each([
      ["WWW.Example.com", "example.com"],
      ["www.blog.example.com", "blog.example.com"],
      ["blog.example.com", "blog.example.com"]
    ])("saves %s as %s", async (domain, expected) => {
      const response = await register(buildWebsiteInput({ domain }));

      expect(response.statusCode).toBe(201);
      expect(response.json().domain).toBe(expected);
    });
  });

  describe("409: duplicate domain", () => {
    it("rejects a second website with the same domain", async () => {
      const input = buildWebsiteInput();
      const first = (await register(input)).json();
      lookupTxt.mockResolvedValue([first.verification.recordValue]);
      await verify(first.dashboardAccessToken);

      const response = await register({ ...input, domain: `www.${input.domain}` });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        title: "Conflict",
        detail: `Website with domain ${input.domain} already exists.`
      });
      expect(await countRows(app, "websites")).toBe(1);
    });
  });

  describe("400: invalid request", () => {
    it("reports every invalid field with its path", async () => {
      const response = await register({ name: "", domain: "", timezone: "Invalid/Timezone" });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        title: "Bad Request",
        detail: "Validation failed",
        validationErrors: expect.arrayContaining([
          expect.objectContaining({ path: "/name", message: "Name is required" }),
          expect.objectContaining({ path: "/domain", message: "Domain is required" }),
          expect.objectContaining({ path: "/timezone", message: "Invalid timezone" })
        ])
      });
      expect(await countRows(app, "websites")).toBe(0);
    });

    it.each(["name", "domain", "timezone"] as const)(
      "rejects a request missing %s",
      async (field) => {
        const input: Record<string, string> = buildWebsiteInput();
        delete input[field];

        const response = await register(input);

        expect(response.statusCode).toBe(400);
        expect(response.json().validationErrors).toEqual(
          expect.arrayContaining([expect.objectContaining({ path: `/${field}` })])
        );
      }
    );

    it("rejects a field of the wrong type", async () => {
      const response = await register({ ...buildWebsiteInput(), name: 123 });

      expect(response.statusCode).toBe(400);
    });
  });

  describe(`POST ${ENDPOINT}/verify`, () => {
    it("stays pending and repeats the DNS record until it is published", async () => {
      const registered = (await register(buildWebsiteInput())).json();

      const response = await verify(registered.dashboardAccessToken);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: "pending",
        websiteId: registered.id,
        domain: registered.domain,
        expiresAt: registered.expiresAt,
        verification: registered.verification
      });
      expect(lookupTxt).toHaveBeenCalledWith(registered.verification.recordName);
    });

    it("verifies once the record is published, and stays verified", async () => {
      const registered = (await register(buildWebsiteInput())).json();
      lookupTxt.mockResolvedValue([registered.verification.recordValue]);
      const expected = { status: "verified", websiteId: registered.id, domain: registered.domain };

      expect((await verify(registered.dashboardAccessToken)).json()).toEqual(expected);
      expect((await verify(registered.dashboardAccessToken)).json()).toEqual(expected);
      expect(await countRows(app, "websites")).toBe(1);
    });

    it("returns 404 for an unknown token", async () => {
      const response = await verify("unknown_token");

      expect(response.statusCode).toBe(404);
    });

    it("returns 400 without a token", async () => {
      const response = await post(`${ENDPOINT}/verify`, {});

      expect(response.statusCode).toBe(400);
    });

    it("returns 503 when DNS cannot be queried", async () => {
      const registered = (await register(buildWebsiteInput())).json();
      lookupTxt.mockRejectedValue(new ServiceUnavailableError("DNS is down"));

      const response = await verify(registered.dashboardAccessToken);

      expect(response.statusCode).toBe(503);
    });

    it("allows 5 attempts a minute per IP", async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        expect((await verify("unknown_token", "192.0.2.1")).statusCode).toBe(404);
      }

      expect((await verify("unknown_token", "192.0.2.1")).statusCode).toBe(429);
    });
  });
});
