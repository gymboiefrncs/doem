import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initialize } from "../../src/client";
import { createBatcher } from "../../src/batcher";
import { openDatabase } from "../../src/idb";
import { createStorage } from "../../src/storage";
import { createTracker } from "../../src/tracker";
import { createTransport } from "../../src/transport";
import type { TrackEvent } from "../../src/types";

const { resetSendingBatch, batcher, track, pageView } = vi.hoisted(() => ({
  resetSendingBatch: vi.fn(),
  batcher: { addEvent: vi.fn(), flush: vi.fn() },
  track: vi.fn(),
  pageView: vi.fn()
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
  createTracker: vi.fn().mockReturnValue({ track, pageView })
}));

type Client = ReturnType<typeof initialize>;

/** Lets pending promise callbacks run, so "was not called" checks mean something. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("initialize", () => {
  // every client registers page listeners, so each one is destroyed even when a test fails
  const started: Client[] = [];
  const start = (config: Parameters<typeof initialize>[0] = { websiteId: "site-1" }) => {
    const client = initialize(config);
    started.push(client);
    return client;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetSendingBatch.mockResolvedValue(undefined);
    batcher.flush.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    for (const client of started.splice(0)) client.destroy();
    await settle();
    vi.restoreAllMocks();
  });

  it("throws when websiteId is missing", () => {
    expect(() => initialize({ websiteId: undefined })).toThrow("[DOEM] websiteId is required");

    expect(openDatabase).not.toHaveBeenCalled();
    expect(createTracker).not.toHaveBeenCalled();
  });

  it("sends to the default API URL", () => {
    start();

    expect(createTransport).toHaveBeenCalledWith({ apiUrl: "http://localhost:3000/api/v1" });
  });

  it("sends to the API URL it is given", () => {
    start({ websiteId: "site-1", apiUrl: "https://api.example.com/v1" });

    expect(createTransport).toHaveBeenCalledWith({ apiUrl: "https://api.example.com/v1" });
  });

  it("returns a usable tracker before the database is open", () => {
    const client = start({ websiteId: "test-website-id" });

    expect(createTracker).toHaveBeenCalledWith({
      websiteId: "test-website-id",
      visitorId: "mock-visitor-id",
      batcher: { addEvent: expect.any(Function), flush: expect.any(Function) }
    });
    expect(client).toEqual({ track, destroy: expect.any(Function) });
    expect(createStorage).not.toHaveBeenCalled();
  });

  it("holds events until the database is open, then forwards them", async () => {
    start();
    const proxy = vi.mocked(createTracker).mock.calls[0][0].batcher;
    const event = { eventId: "event-1" } as TrackEvent;

    const added = proxy.addEvent(event);
    expect(batcher.addEvent).not.toHaveBeenCalled();
    await added;

    expect(createStorage).toHaveBeenCalledWith({});
    expect(createBatcher).toHaveBeenCalledTimes(1);
    expect(batcher.addEvent).toHaveBeenCalledWith(event);
  });

  it("logs when the database cannot be opened", async () => {
    const error = new Error("idb failed");
    vi.mocked(openDatabase).mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    start();
    await settle();

    expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to initialize SDK", error);
    expect(createBatcher).not.toHaveBeenCalled();
  });

  it("puts batches left in sending back to pending during initialization", async () => {
    start();

    await vi.waitFor(() => expect(resetSendingBatch).toHaveBeenCalledTimes(1));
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

    start();

    await vi.waitFor(() => expect(order).toEqual(["reset", "flush"]));
  });

  it("still flushes and logs when the reset fails", async () => {
    const error = new Error("idb failed");
    resetSendingBatch.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    start();

    await vi.waitFor(() => expect(batcher.flush).toHaveBeenCalledTimes(1));
    expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to reset sending batches", error);
  });

  it("logs when the initial flush fails", async () => {
    const error = new Error("flush failed");
    batcher.flush.mockRejectedValueOnce(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    start();

    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        "[DOEM] Failed to flush batches on initialization",
        error
      )
    );
  });

  describe("leaving the page", () => {
    // let the initial flush finish, so only flushes caused by the page exit are counted
    const startAndSettle = async () => {
      const client = start();
      await vi.waitFor(() => expect(batcher.flush).toHaveBeenCalledTimes(1));
      batcher.flush.mockClear();
      return client;
    };

    it("flushes on pagehide", async () => {
      await startAndSettle();

      window.dispatchEvent(new Event("pagehide"));
      await settle();

      expect(batcher.flush).toHaveBeenCalledTimes(1);
    });

    it("flushes when the page becomes hidden, but not when it becomes visible", async () => {
      await startAndSettle();
      const visibility = vi.spyOn(document, "visibilityState", "get");

      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(batcher.flush).not.toHaveBeenCalled();

      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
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
      await settle();

      expect(batcher.flush).not.toHaveBeenCalled();
    });
  });

  describe("automatic page views", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      history.replaceState(null, "", "/home");
      pageView.mockClear();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("records automatic page view on initialization", async () => {
      start();

      expect(pageView).toHaveBeenCalledTimes(1);
      expect(pageView).toHaveBeenCalledWith(undefined);
    });

    it("records a page view when navigating with pushState", () => {
      start();

      const previousUrl = window.location.href;

      history.pushState(null, "", "/pricing");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(2);
      expect(pageView).toHaveBeenLastCalledWith(previousUrl);
    });

    it("records a page view when navigating backward or forward", () => {
      start();

      history.replaceState(null, "", "/about");
      window.dispatchEvent(new PopStateEvent("popstate"));
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(2);
    });

    it("stops recording automatic page views after destroy", () => {
      const client = start();

      client.destroy();

      history.pushState(null, "", "/contact");
      window.dispatchEvent(new PopStateEvent("popstate"));
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(1);
    });
  });
});
