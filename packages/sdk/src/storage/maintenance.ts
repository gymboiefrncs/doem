import type { StoredBatch, StoredEvent } from "../types";
import { BATCHES_STORE, EVENTS_STORE } from "./schema";
import { runTransaction } from "./tx";

/**
 * Deletes events older than `maxAgeMs`, plus batches that are that old and no longer have a
 * live event. Resolves with the number of events removed.
 */
export const pruneExpired = (db: IDBDatabase, maxAgeMs: number): Promise<number> => {
  return runTransaction(db, [EVENTS_STORE, BATCHES_STORE], "readwrite", (tx) => {
    const eventStore = tx.objectStore(EVENTS_STORE);
    const batchStore = tx.objectStore(BATCHES_STORE);
    const cutoff = Date.now() - maxAgeMs;
    const liveBatchIds = new Set<string>();
    let removed = 0;

    const pruneOrphanedBatches = () => {
      const request = batchStore.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;

        const batch = cursor.value as StoredBatch;
        if (!liveBatchIds.has(batch.batchId) && batch.createdAt < cutoff) {
          cursor.delete();
        }
        cursor.continue();
      };
    };

    const request = eventStore.openCursor();

    request.onsuccess = () => {
      const cursor = request.result;

      // all events seen, so the live batches are known and the batches can be checked
      if (!cursor) {
        pruneOrphanedBatches();
        return;
      }

      const event = cursor.value as StoredEvent;
      if (event.createdAt < cutoff) {
        cursor.delete();
        removed++;
      } else if (event.batchId !== null) {
        liveBatchIds.add(event.batchId);
      }
      cursor.continue();
    };

    return () => removed;
  });
};
