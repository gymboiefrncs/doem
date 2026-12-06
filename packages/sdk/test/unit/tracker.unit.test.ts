import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTracker } from "../../src/tracker";
import { createBatcher } from "../../src/batcher";

const { addEvent } = vi.hoisted(() => ({
  addEvent: vi.fn()
}));

vi.mock("../../src/session", () => ({
  getOrCreateSession: vi.fn(() => ({ sessionId: "mock-session-id", lastActivity: 0 }))
}));

vi.mock("../../src/storage", () => ({ createStorage: vi.fn(() => {}) }));

const config = {
  websiteId: "test-website-id",
  batcher: { addEvent } as unknown as ReturnType<typeof createBatcher>,
  visitorId: "mock-visitor-id"
};

const NOW = new Date("2026-01-01T00:00:00.000Z");

describe("createTracker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    addEvent.mockResolvedValue(undefined);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubGlobal("crypto", { randomUUID: () => "mock-event-id" });
    document.title = "Test Page";
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("track", () => {
    it("exposes a track and trackPageView function", async () => {
      const tracker = await createTracker(config);
      expect(tracker).toHaveProperty("track");
      expect(tracker).toHaveProperty("trackPageView");
    });

    it("builds a complete event from the current page state", async () => {
      const tracker = await createTracker(config);

      const event = tracker.track("button_click", { plan: "pro" });

      expect(event).toEqual({
        eventId: "mock-event-id",
        websiteId: config.websiteId,
        visitorId: "mock-visitor-id",
        sessionId: "mock-session-id",
        eventName: "button_click",
        properties: { plan: "pro" },
        url: window.location.href,
        title: "Test Page",
        referrer: undefined,
        timestamp: NOW.getTime()
      });
    });

    it("adds the same event it returns through the batcher", async () => {
      const tracker = await createTracker(config);

      const event = tracker.track("button_click", { plan: "pro" });

      expect(addEvent).toHaveBeenCalledTimes(1);
      expect(addEvent).toHaveBeenCalledWith(event);
    });

    it("includes the referrer when the document has one", async () => {
      vi.spyOn(document, "referrer", "get").mockReturnValue("https://example.com/");
      const tracker = await createTracker(config);

      const event = tracker.track("page_view");

      expect(event.referrer).toBe("https://example.com/");
    });

    it("logs and still returns the event when adding it to the batcher fails", async () => {
      const error = new Error("boom");
      addEvent.mockRejectedValueOnce(error);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const tracker = await createTracker(config);

      const event = tracker.track("button_click");
      await vi.advanceTimersByTimeAsync(0);

      expect(event.eventName).toBe("button_click");
      expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to add event to batcher:", error);
    });

    it("does not send an event larger than the max size", async () => {
      const tracker = await createTracker(config);
      tracker.track("big", { data: "x".repeat(10 * 1024) });

      expect(addEvent).not.toHaveBeenCalled();
    });

    it("does not send an event that cannot be serialized", async () => {
      const tracker = await createTracker(config);
      const circular: Record<string, unknown> = {};
      circular.self = circular;

      tracker.track("circular", circular);

      expect(addEvent).not.toHaveBeenCalled();
    });
  });
});
