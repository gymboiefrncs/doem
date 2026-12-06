import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { openDatabase } from "../../src/idb";
import { MAX_REJECTION_ATTEMPTS } from "../../src/retry";
import { createStorage, type EventStorage } from "../../src/storage";
import { DB_NAME } from "../../src/storage/schema";
import type { StoredEvent, TrackEvent } from "../../src/types";

const WEBSITE_ID = "site-1";

const makeEvent = (eventId: string): TrackEvent => ({
  eventId,
  websiteId: WEBSITE_ID,
  visitorId: "visitor-1",
  sessionId: "session-1",
  eventName: "test_event",
  url: "http://localhost/",
  timestamp: Date.now()
});

const deleteDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });

let db: IDBDatabase;
let storage: EventStorage;

beforeEach(async () => {
  await deleteDatabase();
  db = await openDatabase();
  storage = createStorage(db);
});

afterEach(async () => {
  db.close();
  await deleteDatabase();
});

const addEvents = async (...ids: string[]): Promise<StoredEvent[]> => {
  for (const id of ids) await storage.addEvent(makeEvent(id));
  return storage.getPendingEvents();
};

describe("storage", () => {
  describe("batches", () => {
    it("looks up a batch's events by batch id and leaves other events out", async () => {
      const pending = await addEvents("e1", "e2", "e3");
      const batch = await storage.createBatch(pending.slice(0, 2));

      const batchEvents = await storage.getBatchEvents(batch.batchId);

      expect(batchEvents.map((event) => event.eventId).sort()).toEqual(["e1", "e2"]);
      expect((await storage.getPendingEvents()).map((event) => event.eventId)).toEqual(["e3"]);
    });

    it("moves a batch that was sending back to pending", async () => {
      const batch = await storage.createBatch(await addEvents("e1"));
      await storage.updateBatchStatus(batch.batchId, "sending");
      expect(await storage.getPendingBatches()).toHaveLength(0);

      await storage.resetSendingBatch();

      expect((await storage.getPendingBatches()).map((b) => b.batchId)).toEqual([batch.batchId]);
    });

    it("drops a batch together with its events", async () => {
      const batch = await storage.createBatch(await addEvents("e1", "e2"));

      expect(await storage.dropBatch(batch.batchId)).toBe(2);

      expect(await storage.getBatchEvents(batch.batchId)).toEqual([]);
      expect(await storage.getPendingBatches()).toEqual([]);
    });
  });

  describe("acknowledgeBatch", () => {
    it("deletes accepted and non-retryable events, and requeues retryable ones", async () => {
      const batch = await storage.createBatch(await addEvents("ok", "bad", "later"));

      const summary = await storage.acknowledgeBatch(batch.batchId, [
        { eventId: "ok", status: "accepted" },
        { eventId: "bad", status: "rejected", code: "INVALID", retryable: false },
        { eventId: "later", status: "rejected", code: "BUSY", retryable: true }
      ] as Parameters<EventStorage["acknowledgeBatch"]>[1]);

      expect(summary.retried).toBe(1);
      expect(summary.dropped).toMatchObject([{ eventId: "bad", cause: "non_retryable" }]);
      expect(await storage.getBatchEvents(batch.batchId)).toEqual([]);
      // the retryable event is waiting for its backoff, so it is not pending yet
      expect(await storage.getPendingEvents()).toEqual([]);
      expect(await storage.getEarliestRetryAt()).not.toBeNull();
    });

    it("deletes a retryable event once it has been rejected too many times", async () => {
      let summary;
      for (let attempt = 1; attempt <= MAX_REJECTION_ATTEMPTS; attempt++) {
        const events = attempt === 1 ? await addEvents("e1") : await requeue();
        const batch = await storage.createBatch(events);
        summary = await storage.acknowledgeBatch(batch.batchId, [
          { eventId: "e1", status: "rejected", retryable: true }
        ] as Parameters<EventStorage["acknowledgeBatch"]>[1]);
      }

      expect(summary?.dropped).toMatchObject([{ eventId: "e1", cause: "attempts_exhausted" }]);
    });
  });

  describe("pruneExpired", () => {
    it("removes events older than the limit and keeps newer ones", async () => {
      await addEvents("e1", "e2");

      expect(await storage.pruneExpired(60_000)).toBe(0);
      expect(await storage.pruneExpired(-60_000)).toBe(2);
      expect(await storage.getPendingEvents()).toEqual([]);
    });
  });
});

describe("database upgrade", () => {
  it("adds the batchId index to a version 1 database and keeps its data", async () => {
    db.close();
    await deleteDatabase();

    // a database as the first SDK release created it: no index
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("events", { keyPath: ["websiteId", "eventId"] });
        request.result.createObjectStore("batches", { keyPath: "batchId" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const stored: StoredEvent = {
      websiteId: WEBSITE_ID,
      eventId: "old-event",
      batchId: "old-batch",
      payload: makeEvent("old-event"),
      createdAt: Date.now()
    };
    await new Promise<void>((resolve, reject) => {
      const tx = v1.transaction("events", "readwrite");
      tx.objectStore("events").add(stored);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    v1.close();

    db = await openDatabase();
    storage = createStorage(db);

    expect((await storage.getBatchEvents("old-batch")).map((event) => event.eventId)).toEqual([
      "old-event"
    ]);
  });
});

/** Makes the stored retryable event due again so it can be batched once more. */
const requeue = async (): Promise<StoredEvent[]> => {
  const tx = db.transaction("events", "readwrite");
  const store = tx.objectStore("events");
  const request = store.openCursor();

  await new Promise<void>((resolve, reject) => {
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      cursor.update({ ...cursor.value, nextAttemptAt: 0 });
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return storage.getPendingEvents();
};
