import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../setup/app.js";

describe("app-wide HTTP behaviour", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await buildTestApp();
  });

  afterAll(() => app.close());

  it("answers 400 to a body that is not valid JSON", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/events",
      headers: { "content-type": "application/json" },
      payload: "{not json"
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      title: "Bad Request",
      status: 400,
      detail: "Malformed JSON body"
    });
  });

  it("answers 404 to a route that does not exist", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/nothing-here" });

    expect(response.statusCode).toBe(404);
  });

  // The SDK posts events from whatever site it is installed on, so any origin must be allowed.
  it("answers a browser's preflight request from any origin", async () => {
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/v1/events",
      headers: {
        origin: "https://customer-site.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type"
      }
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("https://customer-site.example");
    expect(response.headers["access-control-allow-methods"]).toContain("POST");
    expect(String(response.headers["access-control-allow-headers"]).toLowerCase()).toContain(
      "content-type"
    );
  });

  it("allows the requesting origin on the actual response too", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/events",
      headers: { origin: "https://customer-site.example" },
      payload: {}
    });

    expect(response.headers["access-control-allow-origin"]).toBe("https://customer-site.example");
  });
});
