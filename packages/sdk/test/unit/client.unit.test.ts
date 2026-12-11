import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  createTracker: vi.fn().mockReturnValue({ track, trackPageView })
}));

type Client = Awaited<ReturnType<typeof initialize>>;

describe("initialize", () => {
  // every client registers page listeners, so each one is destroyed even when a test fails
  const started: Client[] = [];
  const start = async (config: Parameters<typeof initialize>[0] = { websiteId: "site-1" }) => {
    const client = await initialize(config);
    started.push(client);
    return client;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetSendingBatch.mockResolvedValue(undefined);
    batcher.flush.mockResolvedValue(undefined);
  });

  afterEach(() => {
    for (const client of started.splice(0)) client.destroy();
    vi.restoreAllMocks();
  });

  it("throws when websiteId is missing", async () => {
    await expect(initialize({ websiteId: undefined })).rejects.toThrow(
      "[DOEM] websiteId is required"
    );

    expect(openDatabase).not.toHaveBeenCalled();
    expect(createTracker).not.toHaveBeenCalled();
  });

  it("sends to the default API URL", async () => {
    await start();

    expect(createTransport).toHaveBeenCalledWith({ apiUrl: "http://localhost:3000/api/v1" });
  });

  it("sends to the API URL it is given", async () => {
    await start({ websiteId: "site-1", apiUrl: "https://api.example.com/v1" });

    expect(createTransport).toHaveBeenCalledWith({ apiUrl: "https://api.example.com/v1" });
  });

  it("creates the tracker with the website, visitor and batcher", async () => {
    const client = await start({ websiteId: "test-website-id" });

    expect(createStorage).toHaveBeenCalledWith({});
    expect(createBatcher).toHaveBeenCalledTimes(1);
    expect(createTracker).toHaveBeenCalledWith({
      websiteId: "test-website-id",
      visitorId: "mock-visitor-id",
      batcher
    });
    expect(client).toEqual({ track, trackPageView, destroy: expect.any(Function) });
  });

  it("puts batches left in sending back to pending during initialization", async () => {
    await start();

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

    await start();

    await vi.waitFor(() => expect(order).toEqual(["reset", "flush"]));
  });

  it("still initializes, logs, and flushes when the reset fails", async () => {
    const error = new Error("idb failed");
    resetSendingBatch.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const client = await start();

    await vi.waitFor(() => expect(batcher.flush).toHaveBeenCalledTimes(1));
    expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to reset sending batches", error);
    expect(client.track).toBe(track);
  });

  it("still initializes and logs when the initial flush fails", async () => {
    const error = new Error("flush failed");
    batcher.flush.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const client = await start();

    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        "[DOEM] Failed to flush batches on initialization",
        error
      )
    );
    expect(client.track).toBe(track);
  });

  describe("leaving the page", () => {
    // let the initial flush finish, so only flushes caused by the page exit are counted
    const startAndSettle = async () => {
      const client = await start();
      await vi.waitFor(() => expect(batcher.flush).toHaveBeenCalledTimes(1));
      batcher.flush.mockClear();
      return client;
    };

    it("flushes on pagehide", async () => {
      await startAndSettle();

      window.dispatchEvent(new Event("pagehide"));

      expect(batcher.flush).toHaveBeenCalledTimes(1);
    });

    it("flushes when the page becomes hidden, but not when it becomes visible", async () => {
      await startAndSettle();
      const visibility = vi.spyOn(document, "visibilityState", "get");

      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(batcher.flush).not.toHaveBeenCalled();

      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(batcher.flush).toHaveBeenCalledTimes(1);
    });

    it("logs when the flush on exit fails", async () => {
      await startAndSettle();
      const error = new Error("flush failed");
      batcher.flush.mockRejectedValueOnce(error);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

      window.dispatchEvent(new Event("pagehide"));

      await vi.waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to flush batches on exit", error)
      );
    });

    it("stops flushing after destroy", async () => {
      const client = await startAndSettle();
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");

      client.destroy();
      window.dispatchEvent(new Event("pagehide"));
      document.dispatchEvent(new Event("visibilitychange"));

      expect(batcher.flush).not.toHaveBeenCalled();
    });
  });
});
