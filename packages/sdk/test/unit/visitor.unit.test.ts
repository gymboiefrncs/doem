import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getVisitorId } from "../../src/visitor";

const WEBSITE_ID = "test-website-id";
const visitorKey = (websiteId: string) => `doem:visitor:${websiteId}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("getVisitorId", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("generates a visitor ID and stores it in localStorage", () => {
    const visitorId = getVisitorId(WEBSITE_ID);

    expect(visitorId).toMatch(UUID);
    expect(localStorage.getItem(visitorKey(WEBSITE_ID))).toBe(visitorId);
  });

  it("returns the same visitor ID when one already exists", () => {
    const first = getVisitorId(WEBSITE_ID);
    const second = getVisitorId(WEBSITE_ID);

    expect(second).toBe(first);
  });

  it("reuses an ID stored by an earlier page load", () => {
    localStorage.setItem(visitorKey(WEBSITE_ID), "stored-visitor-id");

    expect(getVisitorId(WEBSITE_ID)).toBe("stored-visitor-id");
  });

  it("generates different visitor IDs for different websites", () => {
    expect(getVisitorId("website-1")).not.toBe(getVisitorId("website-2"));
  });

  it("keeps the same visitor ID for the page when localStorage is blocked", () => {
    // the in-memory fallback outlives a test, so this one uses a website no other test touches
    const websiteId = crypto.randomUUID();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    const first = getVisitorId(websiteId);
    const second = getVisitorId(websiteId);

    expect(first).toMatch(UUID);
    expect(second).toBe(first);
  });
});
