import { createBatcher, type Batcher } from "./batcher";
import { openDatabase } from "./idb";
import { trackPageViews } from "./pageviews";
import { createStorage, type EventStorage } from "./storage";
import { createTracker } from "./tracker";
import { createTransport } from "./transport";
import { getVisitorId } from "./visitor";

export interface DoemConfig {
  websiteId: string | undefined;
  /** Base URL of the DOEM API. Defaults to the local development server. */
  apiUrl?: string;
}

const DEFAULT_URL = "http://localhost:3000/api/v1";

/**
 * Sends whatever is queued when the page is hidden or closed, since the page may not come back.
 * Returns a function that removes the listeners again.
 */
const flushOnPageExit = (batcher: Batcher): (() => void) => {
  const flush = () => {
    batcher
      .flush({ keepalive: true })
      .catch((error) => console.error("[DOEM] Failed to flush batches on exit", error));
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      flush();
    }
  };

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", flush);

  return () => {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("pagehide", flush);
  };
};

/**
 * Batches left in the "sending" state belong to a page that went away mid-request. Put them
 * back in the queue, then send everything that is waiting.
 */
const recoverAndFlush = async (storage: EventStorage, batcher: Batcher) => {
  try {
    await storage.resetSendingBatch();
  } catch (error) {
    console.error("[DOEM] Failed to reset sending batches", error);
  }

  try {
    await batcher.flush();
  } catch (error) {
    console.error("[DOEM] Failed to flush batches on initialization", error);
  }
};

export const initialize = (config: DoemConfig) => {
  const { websiteId, apiUrl = DEFAULT_URL } = config;
  if (!websiteId) {
    throw new Error("[DOEM] websiteId is required");
  }

  const visitorId = getVisitorId(websiteId);
  const transport = createTransport({ apiUrl });

  const ready = openDatabase()
    .then((db) => {
      const storage = createStorage(db);
      const batcher = createBatcher(storage, transport);
      void recoverAndFlush(storage, batcher);
      return batcher;
    })
    .catch((error) => {
      console.error("[DOEM] Failed to initialize SDK", error);
      return null;
    });

  /**
   * The real batcher only exists once the database has opened, but the tracker and the
   * page-exit listeners need one right away. This proxy waits for the real batcher,
   * then forwards the call to it.
   */
  const batcher: Batcher = {
    addEvent: async (event) => (await ready)?.addEvent(event),
    flush: async (options) => (await ready)?.flush(options)
  };

  const tracker = createTracker({ websiteId, batcher, visitorId });
  const stopPageViews = trackPageViews(tracker.pageView);
  const stopExitFlush = flushOnPageExit(batcher);

  return {
    track: tracker.track,
    destroy: () => {
      stopPageViews();
      stopExitFlush();
    }
  };
};
