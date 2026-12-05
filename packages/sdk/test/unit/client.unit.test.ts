import { beforeEach, describe, expect, it, vi } from "vitest";

import { initialize } from "../../src/client";
import { createBatcher } from "../../src/batcher";
import { openDatabase } from "../../src/idb";
import { createStorage } from "../../src/storage";
import { createTracker } from "../../src/tracker";
import { createTransport } from "../../src/transport";

const { resetSendingBatch, batcher, track, trackPageView } = vi.hoisted(() => ({
  resetSendingBatch: vi.fn(),
  batcher: { addEvent: vi.fn(), flush: vi.fn() },
  track: vi.fn(),
  trackPageView: vi.fn()
}));

vi.mock("../../src/idb", () => ({
  openDatabase: vi.fn().mockResolvedValue({})
}));

vi.mock("../../src/storage", () => ({
  createStorage: vi.fn(() => ({ resetSendingBatch }))
}));

vi.mock("../../src/transport", () => ({
  createTransport: vi.fn(() => ({}))
}));

vi.mock("../../src/batcher", () => ({
  createBatcher: vi.fn(() => batcher)
}));

vi.mock("../../src/visitor", () => ({
  getVisitorId: vi.fn(() => "mock-visitor-id")
}));

vi.mock("../../src/tracker", () => ({
  createTracker: vi.fn().mockResolvedValue({ track, trackPageView })
}));

describe("initialize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSendingBatch.mockResolvedValue(undefined);
    batcher.flush.mockResolvedValue(undefined);
  });

  it("throws when websiteId is missing", async () => {
    await expect(() => initialize({ websiteId: undefined })).rejects.toThrow(
      "[DOEM] websiteId is required"
    );

    expect(openDatabase).not.toHaveBeenCalled();
    expect(createTracker).not.toHaveBeenCalled();
  });

  it("sends to the default API URL", async () => {
    await initialize({ websiteId: "test-website-id" });

    expect(createTransport).toHaveBeenCalledWith({ apiUrl: "http://localhost:3000/api/v1" });
  });

  it("creates the tracker with the website, visitor and batcher", async () => {
    const result = await initialize({ websiteId: "test-website-id" });

    expect(createStorage).toHaveBeenCalledWith({});
    expect(createBatcher).toHaveBeenCalledTimes(1);
    expect(createTracker).toHaveBeenCalledWith({
      websiteId: "test-website-id",
      visitorId: "mock-visitor-id",
      batcher
    });
    expect(result).toEqual({ track, trackPageView });
  });

  it("puts batches left in sending back to pending during initialization", async () => {
    await initialize({ websiteId: "test-website-id" });

    expect(resetSendingBatch).toHaveBeenCalledTimes(1);
  });

  it("flushes only after sending batches have been reset", async () => {
    const order: string[] = [];
    resetSendingBatch.mockImplementation(async () => {
      await Promise.resolve();
      order.push("reset");
    });
    batcher.flush.mockImplementation(async () => {
      order.push("flush");
    });

    await initialize({ websiteId: "test-website-id" });

    await vi.waitFor(() => expect(order).toEqual(["reset", "flush"]));
  });

  it("still initializes, logs, and flushes when the reset fails", async () => {
    const error = new Error("idb failed");
    resetSendingBatch.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await initialize({ websiteId: "test-website-id" });

    await vi.waitFor(() => expect(batcher.flush).toHaveBeenCalledTimes(1));
    expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to reset sending batches", error);
    expect(result).toEqual({ track, trackPageView });
    consoleError.mockRestore();
  });

  it("still initializes and logs when the initial flush fails", async () => {
    const error = new Error("flush failed");
    batcher.flush.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await initialize({ websiteId: "test-website-id" });

    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        "[DOEM] Failed to flush batches on initialization",
        error
      )
    );
    expect(result).toEqual({ track, trackPageView });
    consoleError.mockRestore();
  });
});
