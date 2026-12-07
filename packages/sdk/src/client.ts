import { createBatcher, type Batcher } from "./batcher";
import { openDatabase } from "./idb";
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
      .flush()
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

export const initialize = async (config: DoemConfig) => {
  const { websiteId, apiUrl = DEFAULT_URL } = config;
  if (!websiteId) {
    throw new Error("[DOEM] websiteId is required");
  }

  const db = await openDatabase();
  const visitorId = getVisitorId(websiteId);
  const transport = createTransport({ apiUrl });
  const storage = createStorage(db);
  const batcher = createBatcher(storage, transport);

  const tracker = createTracker({ websiteId, batcher, visitorId });

  const stopFlushingOnExit = flushOnPageExit(batcher);

  void recoverAndFlush(storage, batcher);

  return {
    track: tracker.track,
    trackPageView: tracker.trackPageView,
    destroy: stopFlushingOnExit
  };
};
