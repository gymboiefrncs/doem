import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, createWebsite, resetDB, TestApp } from "../../setup/app.js";
import { randomBytes } from "node:crypto";

const ACCESS_ENDPOINT = "/api/v1/dashboard/access";

let app: TestApp;
let dashboardToken: string;

type ResponseCookie = { name: string; value: string; maxAge?: number };

describe(`POST ${ACCESS_ENDPOINT}`, () => {
  beforeAll(async () => {
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await resetDB(app);
    const website = await createWebsite(app);
    dashboardToken = website.dashboardAccessToken;
  });

  afterAll(() => app.close());

  // returns 204 when submit a valid token
  it("returns 204 when submit a valid token", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: { dashboardToken }
    });

    expect(response.statusCode).toBe(204);
    expect(response.cookies).toHaveLength(1);
  });

  // return 401 for unknown dashboard token
  it("returns 401 for invalid dashboard token", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: { dashboardToken: "unknown_dashboard_token" }
    });

    expect(response.statusCode).toBe(401);
    expect(response.cookies).toHaveLength(0);
  });

  // return 400 for empty dashboard token
  it("returns 400 for empty dashboard token", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: { dashboardToken: "" }
    });

    expect(response.statusCode).toBe(400);
    expect(response.cookies).toHaveLength(0);
  });

  // return 400 for whitespace only dashboard token
  it("returns 400 for whitespace only dashboard token", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: { dashboardToken: "   " }
    });

    expect(response.statusCode).toBe(400);
    expect(response.cookies).toHaveLength(0);
  });

  // return 400 for missing dashboard token
  it("returns 400 for missing dashboard token", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: {}
    });

    expect(response.statusCode).toBe(400);
    expect(response.cookies).toHaveLength(0);
  });

  // return 400 if exceeds max length of 200
  it("returns 400 for exceeding dashboard token max length", async () => {
    const response = await app.inject({
      method: "POST",
      url: ACCESS_ENDPOINT,
      payload: { dashboardToken: "a".repeat(201) }
    });

    expect(response.statusCode).toBe(400);
    expect(response.cookies).toHaveLength(0);
  });
});

describe(`DELETE ${ACCESS_ENDPOINT}`, () => {
  beforeAll(async () => {
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await resetDB(app);
  });

  afterAll(() => app.close());

  // clear cookie and returns 204
  it("clears cookie and returs 204", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: ACCESS_ENDPOINT,
      headers: {
        cookie: `dashboard_token=${dashboardToken}`
      }
    });

    expect(response.statusCode).toBe(204);

    const cookie = response.cookies.find(
      (cookie: ResponseCookie) => cookie.name === "dashboard_token"
    );

    expect(cookie).toBeDefined();
    expect(cookie!.value).toBe("");
    expect(cookie!.maxAge).toBe(0);
  });

  // clear cookie and returns 204 even if no cookie is set
  it("clears cookie and returns 204 even if no cookie is set", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: ACCESS_ENDPOINT
    });

    expect(response.statusCode).toBe(204);

    const setCookie = response.headers["set-cookie"];

    const cookie = response.cookies.find(
      (cookie: ResponseCookie) => cookie.name === "dashboard_token"
    );

    expect(cookie).toBeDefined();
    expect(cookie!.value).toBe("");
    expect(cookie!.maxAge).toBe(0);
  });
});
