import type { TrackEvent } from "../types";
import { EVENTS_STORE } from "./schema";
import { collectWhere, runTransaction } from "./tx";
import type { StoredEvent } from "./types";

export const MAX_STORED_EVENTS = 1000;
export const TRIM_TO = 900;

export const addEvent = (db: IDBDatabase, event: TrackEvent): Promise<number> => {
  const storedEvent: StoredEvent = {
    websiteId: event.websiteId,
    eventId: event.eventId,
    batchId: null,
    payload: event,
    createdAt: Date.now(),
    attemptCount: 0,
    nextAttemptAt: null
  };

  let removed = 0;

  return runTransaction(db, EVENTS_STORE, "readwrite", (tx) => {
    const store = tx.objectStore(EVENTS_STORE);
    store.add(storedEvent);

    const count = store.count();
    count.onsuccess = () => {
      if (count.result <= MAX_STORED_EVENTS) return;

      const all = store.getAll();
      all.onsuccess = () => {
        const oldestFirst = (all.result as StoredEvent[]).sort((a, b) => a.createdAt - b.createdAt);
        const excess = oldestFirst.length - TRIM_TO;
        for (const old of oldestFirst.slice(0, excess)) {
          store.delete([old.websiteId, old.eventId]);
        }
        removed = excess;
      };
    };
    return () => removed;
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
  return runTransaction(db, EVENTS_STORE, "readonly", (tx) =>
    collectWhere<StoredEvent>(tx.objectStore(EVENTS_STORE), (event) => event.batchId === batchId)
  );
};
