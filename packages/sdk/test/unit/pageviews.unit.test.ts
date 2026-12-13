import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackPageViews } from "../../src/pageviews";

const originalPushState = history.pushState;

describe("trackPageViews", () => {
  let stop: (() => void) | undefined;

  /** Starts tracking with a fresh spy, and remembers the cleanup for afterEach. */
  const startTracking = () => {
    const pageView = vi.fn();
    stop = trackPageViews(pageView);
    return pageView;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    history.replaceState(null, "", "/home");
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    history.pushState = originalPushState;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("first page view", () => {
    it("is recorded straight away, leaving the referrer to the tracker's default", () => {
      const pageView = startTracking();

      expect(pageView).toHaveBeenCalledTimes(1);
      expect(pageView).toHaveBeenCalledWith(undefined);
    });

    it("waits for DOMContentLoaded while the document is still loading", () => {
      vi.spyOn(document, "readyState", "get").mockReturnValue("loading");

      const pageView = startTracking();
      expect(pageView).not.toHaveBeenCalled();

      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(pageView).toHaveBeenCalledTimes(1);
    });
  });

  describe("navigation", () => {
    it("records a page view after pushState, with the previous URL as referrer", () => {
      const pageView = startTracking();
      const previousUrl = location.href;

      history.pushState(null, "", "/pricing");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(2);
      expect(pageView).toHaveBeenLastCalledWith(previousUrl);
    });

    it("records a page view when only the query string changes", () => {
      const pageView = startTracking();

      history.pushState(null, "", "/home?plan=pro");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(2);
    });

    it("ignores pushState to the page the visitor is already on", () => {
      const pageView = startTracking();

      history.pushState(null, "", "/home");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(1);
    });

    it("ignores changes that only affect the #hash", () => {
      const pageView = startTracking();

      history.pushState(null, "", "/home#features");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(1);
    });

    it("records a page view on back and forward navigation (popstate)", () => {
      const pageView = startTracking();

      history.replaceState(null, "", "/about"); // the browser has already changed the URL
      window.dispatchEvent(new PopStateEvent("popstate"));
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(2);
    });

    it("does not treat replaceState as a navigation", () => {
      const pageView = startTracking();

      history.replaceState(null, "", "/about");
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(1);
    });
  });

  describe("cleanup", () => {
    it("stops recording navigations and back/forward moves", () => {
      const pageView = startTracking();
      stop?.();

      history.pushState(null, "", "/contact");
      window.dispatchEvent(new PopStateEvent("popstate"));
      vi.runAllTimers();

      expect(pageView).toHaveBeenCalledTimes(1);
    });

    it("puts the original pushState back", () => {
      startTracking();
      expect(history.pushState).not.toBe(originalPushState);

      stop?.();

      expect(history.pushState).toBe(originalPushState);
    });

    it("leaves pushState alone when another library has wrapped it since", () => {
      startTracking();
      const ours = history.pushState;
      const theirs: typeof history.pushState = (...args) => {
        ours.apply(history, args);
      };
      history.pushState = theirs;

      stop?.();

      expect(history.pushState).toBe(theirs);
    });
  });
});
