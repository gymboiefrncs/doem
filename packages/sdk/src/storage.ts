import { getRetryDelay, MAX_REJECTION_ATTEMPTS, MAX_REJECTION_ATTEMPTS_BATCH } from "./retry";
import type { TrackEvent } from "./tracker";
import type { AcknowledgeSummary, DroppedEvent, result, StoredBatch, StoredEvent } from "./types";

export const createStorage = (db: IDBDatabase) => {
  const addEvent = (event: TrackEvent): Promise<void> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("events", "readwrite");
      const store = tx.objectStore("events");
      const storedEvent: StoredEvent = {
        websiteId: event.websiteId,
        eventId: event.eventId,
        batchId: null,
        payload: event,
        createdAt: Date.now(),
        attemptCount: 0,
        nextAttemptAt: null
      };

      store.add(storedEvent);

      tx.oncomplete = () => {
        resolve();
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };
  const createBatch = (events: StoredEvent[]): Promise<StoredBatch> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["events", "batches"], "readwrite");
      const batchStore = tx.objectStore("batches");
      const eventStore = tx.objectStore("events");
      const storedBatch: StoredBatch = {
        batchId: crypto.randomUUID(),
        websiteId: events[0].websiteId,
        eventIds: events.map((event) => event.eventId),
        status: "pending",
        attemptCount: 0,
        createdAt: Date.now(),
        nextAttemptAt: null
      };

      for (const event of events) {
        const updatedEvent: StoredEvent = {
          ...event,
          batchId: storedBatch.batchId
        };
        eventStore.put(updatedEvent);
      }

      batchStore.add(storedBatch);

      tx.oncomplete = () => {
        resolve(storedBatch);
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  /** Every event that is not part of a batch, including ones waiting for a retry time. */
  const getUnbatchedEvents = (): Promise<StoredEvent[]> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("events", "readonly");
      const eventStore = tx.objectStore("events");
      const unbatchedEvents: StoredEvent[] = [];

      const request = eventStore.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          return;
        }

        const event = cursor.value as StoredEvent;
        if (event.batchId === null) {
          unbatchedEvents.push(event);
        }
        cursor.continue();
      };

      request.onerror = () => {
        reject(request.error);
      };

      tx.oncomplete = () => {
        resolve(unbatchedEvents);
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  const getAllBatches = (): Promise<StoredBatch[]> => {
    return new Promise((resolve, reject) => {
      const request = db.transaction("batches", "readonly").objectStore("batches").getAll();
      request.onsuccess = () => resolve(request.result as StoredBatch[]);
      request.onerror = () => reject(request.error);
    });
  };

  /** Events ready to be batched: not in a batch, and past their retry time (if any). */
  const getPendingEvents = async (): Promise<StoredEvent[]> => {
    const now = Date.now();
    const unbatched = await getUnbatchedEvents();
    return unbatched.filter((event) => (event.nextAttemptAt ?? 0) <= now);
  };

  /** The soonest retry time among events that are still waiting, or null if none are. */
  const getEarliestRetryAt = async (): Promise<number | null> => {
    const now = Date.now();
    const unbatched = await getUnbatchedEvents();
    const batches = await getAllBatches();
    let earliest: number | null = null;

    const consider = (retryAt: number) => {
      if (retryAt > now && (earliest === null || retryAt < earliest)) {
        earliest = retryAt;
      }
    };

    for (const event of unbatched) {
      consider(event.nextAttemptAt ?? 0);
    }

    for (const batch of batches) {
      consider(batch.nextAttemptAt ?? 0);
    }

    return earliest;
  };

  const getPendingBatches = (): Promise<StoredBatch[]> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("batches", "readonly");
      const batchStore = tx.objectStore("batches");
      const pendingBatches: StoredBatch[] = [];
      const request = batchStore.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          return;
        }

        const batch = cursor.value as StoredBatch;
        const isDue = (batch.nextAttemptAt ?? 0) <= Date.now();
        if ((batch.status === "pending" || batch.status === "retry") && isDue) {
          pendingBatches.push(batch);
        }
        cursor.continue();
      };

      request.onerror = () => {
        reject(request.error);
      };

      tx.oncomplete = () => {
        resolve(pendingBatches);
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  const getBatchEvents = (batchId: string): Promise<StoredEvent[]> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("events", "readonly");
      const eventStore = tx.objectStore("events");
      const batchEvents: StoredEvent[] = [];

      const request = eventStore.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          return;
        }
        const event = cursor.value as StoredEvent;
        if (event.batchId === batchId) {
          batchEvents.push(event);
        }
        cursor.continue();
      };
      request.onerror = () => {
        reject(request.error);
      };
      tx.oncomplete = () => {
        resolve(batchEvents);
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  const resetSendingBatch = (): Promise<void> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("batches", "readwrite");
      const batchStore = tx.objectStore("batches");
      const request = batchStore.openCursor();

      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;

        const batch = cursor.value as StoredBatch;

        if (batch.status === "sending") {
          batch.status = "pending";
          cursor.update(batch);
        }

        cursor.continue();
      };

      request.onerror = () => {
        reject(request.error);
      };

      tx.oncomplete = () => {
        resolve();
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  const updateBatchStatus = (
    batchId: string,
    status: "pending" | "sending" | "retry"
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("batches", "readwrite");
      const batchStore = tx.objectStore("batches");
      const request = batchStore.get(batchId);

      request.onsuccess = () => {
        const batch = request.result as StoredBatch;
        if (!batch) return;

        batch.status = status;
        batchStore.put(batch);
      };

      tx.oncomplete = () => {
        resolve();
      };

      tx.onerror = () => {
        reject(tx.error);
      };

      tx.onabort = () => {
        reject(tx.error);
      };
    });
  };

  /**
   * Applies the backend's per-event results in one transaction:
   * - accepted: delete the event.
   * - rejected, not retryable: delete the event (reported in `dropped`).
   * - rejected, retryable (or no flag, e.g. an older backend): count the attempt and put the
   *   event back to pending with a backoff time, or delete it once the attempt cap is reached.
   * The batch record is always deleted.
   */
  const acknowledgeBatch = (batchId: string, results: result[]): Promise<AcknowledgeSummary> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["events", "batches"], "readwrite");
      const batchStore = tx.objectStore("batches");
      const eventStore = tx.objectStore("events");
      const summary: AcknowledgeSummary = { dropped: [], retried: 0 };
      const now = Date.now();

      const batchRequest = batchStore.get(batchId);

      batchRequest.onsuccess = () => {
        const batch = batchRequest.result as StoredBatch;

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
            summary.dropped.push({ ...dropInfo, cause: "non_retryable" } satisfies DroppedEvent);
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

      tx.oncomplete = () => resolve(summary);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  /** Deletes a batch and all of its events. Used when the backend says the request can never succeed. */
  const dropBatch = (batchId: string): Promise<number> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["events", "batches"], "readwrite");
      const batchStore = tx.objectStore("batches");
      const eventStore = tx.objectStore("events");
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

      tx.oncomplete = () => resolve(dropped);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  const recordBatchFailure = (batchId: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["events", "batches"], "readwrite");
      const batchStore = tx.objectStore("batches");
      const eventStore = tx.objectStore("events");

      const batchRequest = batchStore.get(batchId);
      batchRequest.onsuccess = () => {
        const batch = batchRequest.result as StoredBatch;
        if (!batch) return;

        const attemptCount = batch.attemptCount + 1;

        if (attemptCount >= MAX_REJECTION_ATTEMPTS_BATCH) {
          for (const event of batch.eventIds) {
            const eventRequest = eventStore.get([batch.websiteId, event]);
            eventRequest.onsuccess = () => {
              const stored = eventRequest.result as StoredEvent;
              if (!stored) return;
              eventStore.put({
                ...stored,
                batchId: null,
                nextAttemptAt: Date.now() + getRetryDelay((stored.attemptCount ?? 0) + 1)
              });
            };
          }
          batchStore.delete(batchId);
          return;
        }

        batchStore.put({
          ...batch,
          status: "retry",
          attemptCount,
          nextAttemptAt: Date.now() + getRetryDelay(attemptCount)
        });
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  const pruneExpired = (maxAgeMs: number): Promise<number> => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["events", "batches"], "readwrite");
      const eventStore = tx.objectStore("events");
      const batchStore = tx.objectStore("batches");
      const cutoff = Date.now() - maxAgeMs;
      const liveBatchIds = new Set<string>();

      let removed = 0;

      const eventRequest = eventStore.openCursor();
      eventRequest.onsuccess = () => {
        const eventCursor = eventRequest.result;

        if (!eventCursor) {
          const batchRequest = batchStore.openCursor();
          batchRequest.onsuccess = () => {
            const batchCursor = batchRequest.result;
            if (!batchCursor) return;

            const batch = batchCursor.value as StoredBatch;
            if (!liveBatchIds.has(batch.batchId) && batch.createdAt < cutoff) {
              batchCursor.delete();
            }
            batchCursor.continue();
          };
          return;
        }

        const event = eventCursor.value as StoredEvent;
        if (event.createdAt < cutoff) {
          eventCursor.delete();
          removed++;
        } else if (event.batchId !== null) {
          liveBatchIds.add(event.batchId);
        }
        eventCursor.continue();
      };
      tx.oncomplete = () => resolve(removed);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  return {
    addEvent,
    createBatch,
    getPendingEvents,
    getEarliestRetryAt,
    getPendingBatches,
    getBatchEvents,
    updateBatchStatus,
    acknowledgeBatch,
    dropBatch,
    resetSendingBatch,
    recordBatchFailure,
    pruneExpired
  };
};
