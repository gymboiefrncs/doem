import { createBatcher } from "./batcher";
import { openDatabase } from "./idb";
import { createStorage } from "./storage";
import { createTracker } from "./tracker";
import { createTransport } from "./transport";
import { getVisitorId } from "./visitor";

export interface DoemConfig {
  websiteId: string | undefined;
}

const DEFAULT_URL = "http://localhost:3000/api/v1";

export const initialize = async (config: DoemConfig) => {
  const { websiteId } = config;
  if (!websiteId) {
    throw new Error("[DOEM] websiteId is required");
  }

  const db = await openDatabase();
  const visitorId = getVisitorId(websiteId);
  const transport = createTransport({ apiUrl: DEFAULT_URL });
  const storage = createStorage(db);
  const batcher = createBatcher(storage, transport);

  const tracker = await createTracker({ websiteId, batcher, visitorId });

  const flushOnExit = () => {
    batcher
      .flush()
      .catch((error) => console.error("[DOEM] Failed to flush batches on exit", error));
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      flushOnExit();
    }
  };

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", flushOnExit);
  }

  // reset any batches that were in the "sending" state
  storage
    .resetSendingBatch()
    .catch((error) => console.error("[DOEM] Failed to reset sending batches", error))
    .then(() => batcher.flush())
    .catch((error) => console.error("[DOEM] Failed to flush batches on initialization", error));

  const destroy = () => {
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", flushOnExit);
    }
  };

  return {
    track: tracker.track,
    trackPageView: tracker.trackPageView,
    destroy
  };
};
