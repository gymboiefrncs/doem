export const DB_NAME = "doem_sdk";

/**
 * Version history:
 * 1 - `events` and `batches` stores.
 * 2 - `batchId` index on `events`, so a batch's events can be looked up without a full scan.
 */
export const DB_VERSION = 2;

export const EVENTS_STORE = "events";
export const BATCHES_STORE = "batches";

/** Index over `events.batchId`. Events that are not in a batch (null) are not indexed. */
export const EVENTS_BY_BATCH_INDEX = "batchId";
