import type { StoredEvent, TrackEvent } from "../types";
import { EVENTS_BY_BATCH_INDEX, EVENTS_STORE } from "./schema";
import { collectWhere, runTransaction } from "./tx";

export const addEvent = (db: IDBDatabase, event: TrackEvent): Promise<void> => {
  const storedEvent: StoredEvent = {
    websiteId: event.websiteId,
    eventId: event.eventId,
    batchId: null,
    payload: event,
    createdAt: Date.now(),
    attemptCount: 0,
    nextAttemptAt: null
  };

  return runTransaction(db, EVENTS_STORE, "readwrite", (tx) => {
    tx.objectStore(EVENTS_STORE).add(storedEvent);
  });
};

/** Every event that is not part of a batch, including ones waiting for a retry time. */
export const getUnbatchedEvents = (db: IDBDatabase): Promise<StoredEvent[]> => {
  return runTransaction(db, EVENTS_STORE, "readonly", (tx) =>
    collectWhere<StoredEvent>(tx.objectStore(EVENTS_STORE), (event) => event.batchId === null)
  );
};

/** Events ready to be batched: not in a batch, and past their retry time (if any). */
export const getPendingEvents = async (db: IDBDatabase): Promise<StoredEvent[]> => {
  const now = Date.now();
  const unbatched = await getUnbatchedEvents(db);
  return unbatched.filter((event) => (event.nextAttemptAt ?? 0) <= now);
};

export const getBatchEvents = (db: IDBDatabase, batchId: string): Promise<StoredEvent[]> => {
  return runTransaction(db, EVENTS_STORE, "readonly", (tx) => {
    const request = tx.objectStore(EVENTS_STORE).index(EVENTS_BY_BATCH_INDEX).getAll(batchId);
    return () => request.result as StoredEvent[];
  });
};
