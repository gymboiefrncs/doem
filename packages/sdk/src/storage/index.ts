import type { BatchStatus, EventResult, StoredEvent } from "./types";
import type { TrackEvent } from "../types";
import { createBatch, getPendingBatches, resetSendingBatches, updateBatchStatus } from "./batches";
import { acknowledgeBatch, dropBatch, recordBatchFailure } from "./delivery";
import { addEvent, getBatchEvents, getPendingEvents } from "./events";
import { pruneExpired } from "./maintenance";
import { getEarliestRetryAt } from "./schedule";

/**
 * Persistent queue of events and batches, backed by IndexedDB.
 *
 * - events.ts: reading and writing single events
 * - batches.ts: grouping events into batches and tracking a batch's status
 * - delivery.ts: what happens to stored data after a send attempt (retry policy)
 * - maintenance.ts: pruning expired data
 * - schedule.ts: when the next retry is due
 */
export const createStorage = (db: IDBDatabase) => ({
  addEvent: (event: TrackEvent) => addEvent(db, event),
  getPendingEvents: () => getPendingEvents(db),
  getBatchEvents: (batchId: string) => getBatchEvents(db, batchId),

  createBatch: (events: StoredEvent[]) => createBatch(db, events),
  getPendingBatches: () => getPendingBatches(db),
  updateBatchStatus: (batchId: string, status: BatchStatus) =>
    updateBatchStatus(db, batchId, status),
  resetSendingBatch: () => resetSendingBatches(db),

  acknowledgeBatch: (batchId: string, results: EventResult[]) =>
    acknowledgeBatch(db, batchId, results),
  dropBatch: (batchId: string) => dropBatch(db, batchId),
  recordBatchFailure: (batchId: string, retryAfterMs: number | null = null) =>
    recordBatchFailure(db, batchId, retryAfterMs),

  getEarliestRetryAt: () => getEarliestRetryAt(db),
  pruneExpired: (maxAgeMs: number) => pruneExpired(db, maxAgeMs)
});

export type EventStorage = ReturnType<typeof createStorage>;
export * from "./types";
