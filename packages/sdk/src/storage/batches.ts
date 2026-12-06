import type { BatchStatus, StoredBatch, StoredEvent } from "../types";
import { BATCHES_STORE, EVENTS_STORE } from "./schema";
import { collectWhere, runTransaction } from "./tx";

/** Groups the given events into a new pending batch. */
export const createBatch = (db: IDBDatabase, events: StoredEvent[]): Promise<StoredBatch> => {
  return runTransaction(db, [EVENTS_STORE, BATCHES_STORE], "readwrite", (tx) => {
    const storedBatch: StoredBatch = {
      batchId: crypto.randomUUID(),
      websiteId: events[0].websiteId,
      eventIds: events.map((event) => event.eventId),
      status: "pending",
      attemptCount: 0,
      createdAt: Date.now(),
      nextAttemptAt: null
    };

    const eventStore = tx.objectStore(EVENTS_STORE);
    for (const event of events) {
      eventStore.put({ ...event, batchId: storedBatch.batchId } satisfies StoredEvent);
    }
    tx.objectStore(BATCHES_STORE).add(storedBatch);

    return () => storedBatch;
  });
};

export const getAllBatches = (db: IDBDatabase): Promise<StoredBatch[]> => {
  return runTransaction(db, BATCHES_STORE, "readonly", (tx) => {
    const request = tx.objectStore(BATCHES_STORE).getAll();
    return () => request.result as StoredBatch[];
  });
};

/** Batches that are waiting to be sent and whose retry time (if any) has passed. */
export const getPendingBatches = (db: IDBDatabase): Promise<StoredBatch[]> => {
  const now = Date.now();

  return runTransaction(db, BATCHES_STORE, "readonly", (tx) =>
    collectWhere<StoredBatch>(
      tx.objectStore(BATCHES_STORE),
      (batch) =>
        (batch.status === "pending" || batch.status === "retry") &&
        (batch.nextAttemptAt ?? 0) <= now
    )
  );
};

export const updateBatchStatus = (
  db: IDBDatabase,
  batchId: string,
  status: BatchStatus
): Promise<void> => {
  return runTransaction(db, BATCHES_STORE, "readwrite", (tx) => {
    const batchStore = tx.objectStore(BATCHES_STORE);
    const request = batchStore.get(batchId);

    request.onsuccess = () => {
      const batch = request.result as StoredBatch | undefined;
      if (!batch) return;

      batchStore.put({ ...batch, status });
    };
  });
};

/** Puts batches that were mid-send when the page went away back in the queue. */
export const resetSendingBatches = (db: IDBDatabase): Promise<void> => {
  return runTransaction(db, BATCHES_STORE, "readwrite", (tx) => {
    const request = tx.objectStore(BATCHES_STORE).openCursor();

    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;

      const batch = cursor.value as StoredBatch;
      if (batch.status === "sending") {
        cursor.update({ ...batch, status: "pending" } satisfies StoredBatch);
      }

      cursor.continue();
    };
  });
};
