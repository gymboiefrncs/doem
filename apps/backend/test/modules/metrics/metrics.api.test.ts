import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, type TestApp } from "../../setup/app.js";

let app: TestApp;

beforeAll(async () => {
  app = await buildTestApp();
});

afterAll(() => app.close());

describe("GET metrics", () => {
  it("lists the available metrics", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/metrics" });

    expect(response.json()).toEqual({ data: [{ id: "event_count", label: "Event count" }] });
  });
});
