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

  // reset any batches that were in the "sending" state
  storage
    .resetSendingBatch()
    .catch((error) => console.error("[DOEM] Failed to reset sending batches", error))
    .then(() => batcher.flush())
    .catch((error) => console.error("[DOEM] Failed to flush batches on initialization", error));

  return {
    track: tracker.track,
    trackPageView: tracker.trackPageView
  };
};
