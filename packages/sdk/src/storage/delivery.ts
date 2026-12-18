import {
  getRetryDelay,
  MAX_REJECTION_ATTEMPTS,
  MAX_BATCH_SEND_FAILURES,
  MAX_RETRY_AFTER_MS,
  delayFor
} from "../retry";
import type { AcknowledgeSummary, EventResult, StoredBatch, StoredEvent } from "./types";
import { BATCHES_STORE, EVENTS_STORE } from "./schema";
import { runTransaction } from "./tx";

/**
 * What happens to stored data once a send attempt is over. These hold the retry policy:
 * they decide whether events are deleted, retried later or kept as they are.
 */

/**
 * Applies the backend's per-event results in one transaction:
 * - accepted: delete the event.
 * - rejected, not retryable: delete the event (reported in `dropped`).
 * - rejected, retryable (or no flag): count the attempt and put the
 *   event back to pending with a backoff time, or delete it once the attempt cap is reached.
 * The batch record is always deleted.
 */
export const acknowledgeBatch = (
  db: IDBDatabase,
  batchId: string,
  results: EventResult[]
): Promise<AcknowledgeSummary> => {
  return runTransaction(db, [EVENTS_STORE, BATCHES_STORE], "readwrite", (tx) => {
    const batchStore = tx.objectStore(BATCHES_STORE);
    const eventStore = tx.objectStore(EVENTS_STORE);
    const summary: AcknowledgeSummary = { dropped: [], retried: 0 };
    const now = Date.now();

    const batchRequest = batchStore.get(batchId);

    batchRequest.onsuccess = () => {
      const batch = batchRequest.result as StoredBatch | undefined;
      if (!batch) return;

      for (const res of results) {
        const eventKey = [batch.websiteId, res.eventId];

        if (res.status === "accepted") {
          eventStore.delete(eventKey);
          continue;
        }

        const dropInfo = { eventId: res.eventId, code: res.code, reason: res.reason };

        if (res.retryable === false) {
          eventStore.delete(eventKey);
          summary.dropped.push({ ...dropInfo, cause: "non_retryable" });
          continue;
        }

        const eventRequest = eventStore.get(eventKey);
        eventRequest.onsuccess = () => {
          const stored = eventRequest.result as StoredEvent | undefined;
          if (!stored) return;

          const attemptCount = (stored.attemptCount ?? 0) + 1;

          if (attemptCount >= MAX_REJECTION_ATTEMPTS) {
            eventStore.delete(eventKey);
            summary.dropped.push({ ...dropInfo, cause: "attempts_exhausted" });
            return;
          }

          eventStore.put({
            ...stored,
            batchId: null,
            attemptCount,
            nextAttemptAt: now + getRetryDelay(attemptCount)
          } satisfies StoredEvent);
          summary.retried++;
        };
      }

      batchStore.delete(batchId);
    };

    return () => summary;
  });
};

/** Deletes a batch and all of its events. Used when the backend says the request can never succeed. */
export const dropBatch = (db: IDBDatabase, batchId: string): Promise<number> => {
  return runTransaction(db, [EVENTS_STORE, BATCHES_STORE], "readwrite", (tx) => {
    const batchStore = tx.objectStore(BATCHES_STORE);
    const eventStore = tx.objectStore(EVENTS_STORE);
    let dropped = 0;

    const batchRequest = batchStore.get(batchId);

    batchRequest.onsuccess = () => {
      const batch = batchRequest.result as StoredBatch | undefined;
      if (!batch) return;

      for (const eventId of batch.eventIds) {
        eventStore.delete([batch.websiteId, eventId]);
        dropped++;
      }
      batchStore.delete(batchId);
    };

    return () => dropped;
  });
};

/**
 * Records a failed send (the request never got a per-event answer, e.g. the network is down).
 * The batch is retried with a backoff. After too many failures it is dissolved: its events go
 * back to pending, to be grouped into a new batch later. Their own attempt counts are left alone,
 * because the events themselves were never rejected.
 */
export const recordBatchFailure = (
  db: IDBDatabase,
  batchId: string,
  retryAfterMs: number | null
): Promise<void> => {
  return runTransaction(db, [EVENTS_STORE, BATCHES_STORE], "readwrite", (tx) => {
    const batchStore = tx.objectStore(BATCHES_STORE);
    const eventStore = tx.objectStore(EVENTS_STORE);

    const batchRequest = batchStore.get(batchId);

    batchRequest.onsuccess = () => {
      const batch = batchRequest.result as StoredBatch | undefined;
      if (!batch) return;

      const attemptCount = batch.attemptCount + 1;

      if (attemptCount >= MAX_BATCH_SEND_FAILURES) {
        for (const eventId of batch.eventIds) {
          const eventRequest = eventStore.get([batch.websiteId, eventId]);

          eventRequest.onsuccess = () => {
            const stored = eventRequest.result as StoredEvent | undefined;
            if (!stored) return;

            eventStore.put({
              ...stored,
              batchId: null,
              nextAttemptAt: Date.now() + delayFor((stored.attemptCount ?? 0) + 1, retryAfterMs)
            } satisfies StoredEvent);
          };
        }
        batchStore.delete(batchId);
        return;
      }

      batchStore.put({
        ...batch,
        status: "retry",
        attemptCount,
        nextAttemptAt: Date.now() + delayFor(attemptCount, retryAfterMs)
      } satisfies StoredBatch);
    };
  });
};
