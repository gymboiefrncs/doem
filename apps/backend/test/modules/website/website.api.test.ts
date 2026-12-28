import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, countRows, resetDB, type TestApp } from "../../setup/app.js";
import { buildWebsiteInput } from "../../setup/factories.js";

const ENDPOINT = "/api/v1/websites";

describe(`POST ${ENDPOINT}`, () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await buildTestApp();
  });

  beforeEach(() => resetDB(app));

  afterAll(() => app.close());

  const register = (payload: object) => app.inject({ method: "POST", url: ENDPOINT, payload });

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
        createdAt: expect.any(String)
      });
      expect(await countRows(app, "websites")).toBe(1);
    });

    it("returns only the documented fields, never the stored hashes", async () => {
      const response = await register(buildWebsiteInput());

      expect(Object.keys(response.json()).sort()).toEqual([
        "createdAt",
        "dashboardAccessToken",
        "domain",
        "id",
        "name",
        "recoveryKey",
        "timezone"
      ]);
    });
  });

  describe("409: duplicate domain", () => {
    it("rejects a second website with the same domain", async () => {
      const input = buildWebsiteInput();
      await register(input);

      const response = await register(input);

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
});
