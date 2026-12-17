import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import {
  MAX_BATCH_SEND_FAILURES,
  MAX_REJECTION_ATTEMPTS,
  RETRY_MAX_DELAY_MS
} from "../../src/retry";
import {
  createStorage,
  type EventResult,
  type EventStorage,
  type StoredBatch,
  type StoredEvent
} from "../../src/storage";
import { makeEvent, WEBSITE_ID } from "../helpers/events";
import {
  discardDatabase,
  openCleanDatabase,
  putRaw,
  storedBatches,
  storedEvents
} from "../helpers/indexeddb";
import { MAX_STORED_EVENTS, TRIM_TO } from "../../src/storage/events";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than any retry backoff, so waiting this long makes every waiting event due again. */
const PAST_ANY_BACKOFF_MS = 2 * RETRY_MAX_DELAY_MS;

let db: IDBDatabase;
let storage: EventStorage;

beforeEach(async () => {
  db = await openCleanDatabase();
  storage = createStorage(db);
});

afterEach(async () => {
  vi.useRealTimers();
  await discardDatabase(db);
});

/** Only `Date` is faked, so IndexedDB keeps working on real timers. */
const useFakeClock = () => vi.useFakeTimers({ toFake: ["Date"] });
const advanceClock = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** Stores the events and returns everything that is now ready to be batched. */
const addEvents = async (...ids: string[]) => {
  for (const id of ids) await storage.addEvent(makeEvent(id));
  return storage.getPendingEvents();
};

const accepted = (eventId: string): EventResult => ({ eventId, status: "accepted" });

const rejected = (eventId: string, retryable: boolean): EventResult => ({
  eventId,
  status: "rejected",
  code: "WEBSITE_NOT_FOUND",
  retryable,
  reason: "Website not found."
});

describe("storage", () => {
  describe("events", () => {
    it("does not offer a rejected event for batching until its retry time", async () => {
      useFakeClock();
      const batch = await storage.createBatch(await addEvents("e1"));
      await storage.acknowledgeBatch(batch.batchId, [rejected("e1", true)]);

      expect(await storage.getPendingEvents()).toEqual([]);

      advanceClock(PAST_ANY_BACKOFF_MS);

      expect((await storage.getPendingEvents()).map((event) => event.eventId)).toEqual(["e1"]);
    });

    it("treats events stored before retries existed as due, and counts their first rejection", async () => {
      // older SDK versions saved events without attemptCount and nextAttemptAt
      const legacy: StoredEvent = {
        websiteId: WEBSITE_ID,
        eventId: "legacy",
        batchId: null,
        payload: makeEvent("legacy"),
        createdAt: Date.now()
      };
      await putRaw(db, "events", legacy);

      const pending = await storage.getPendingEvents();
      expect(pending.map((event) => event.eventId)).toEqual(["legacy"]);

      const batch = await storage.createBatch(pending);
      await storage.acknowledgeBatch(batch.batchId, [rejected("legacy", true)]);

      expect(await storedEvents(db)).toMatchObject([{ eventId: "legacy", attemptCount: 1 }]);
    });
  });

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
        accepted("ok"),
        rejected("bad", false),
        rejected("later", true)
      ]);

      expect(summary.retried).toBe(1);
      expect(summary.dropped).toMatchObject([{ eventId: "bad", cause: "non_retryable" }]);
      expect(await storage.getBatchEvents(batch.batchId)).toEqual([]);
      // the retryable event is waiting for its backoff, so it is not pending yet
      expect(await storage.getPendingEvents()).toEqual([]);
      expect(await storage.getEarliestRetryAt()).not.toBeNull();
      expect(await storedEvents(db)).toMatchObject([{ eventId: "later", attemptCount: 1 }]);
    });

    it("deletes a retryable event once it has been rejected too many times", async () => {
      useFakeClock();
      await addEvents("e1");

      for (let attempt = 1; attempt < MAX_REJECTION_ATTEMPTS; attempt++) {
        const batch = await storage.createBatch(await storage.getPendingEvents());
        const summary = await storage.acknowledgeBatch(batch.batchId, [rejected("e1", true)]);

        expect(summary).toMatchObject({ retried: 1, dropped: [] });
        advanceClock(PAST_ANY_BACKOFF_MS);
      }

      const lastBatch = await storage.createBatch(await storage.getPendingEvents());
      const summary = await storage.acknowledgeBatch(lastBatch.batchId, [rejected("e1", true)]);

      expect(summary.retried).toBe(0);
      expect(summary.dropped).toMatchObject([{ eventId: "e1", cause: "attempts_exhausted" }]);
      expect(await storedEvents(db)).toEqual([]);
    });
  });

  describe("recordBatchFailure", () => {
    beforeEach(useFakeClock);

    const makeBatch = async () => storage.createBatch(await addEvents("e1", "e2", "e3"));

    it("keeps the batch and counts each failure below the cap", async () => {
      const batch = await makeBatch();

      for (let i = 1; i < MAX_BATCH_SEND_FAILURES; i++) {
        await storage.recordBatchFailure(batch.batchId);
      }

      const [stored] = await storedBatches(db);
      expect(stored.attemptCount).toBe(MAX_BATCH_SEND_FAILURES - 1);
      expect(stored.status).toBe("retry");
      expect(stored.nextAttemptAt).toBeGreaterThan(Date.now());

      const events = await storedEvents(db);
      expect(events).toHaveLength(3);
      expect(events.every((event) => event.batchId === batch.batchId)).toBe(true);
    });

    it("releases the events back to unbatched once the cap is reached", async () => {
      const batch = await makeBatch();

      for (let i = 0; i < MAX_BATCH_SEND_FAILURES; i++) {
        await storage.recordBatchFailure(batch.batchId);
      }

      expect(await storedBatches(db)).toHaveLength(0);

      const events = await storedEvents(db);
      expect(events).toHaveLength(3);
      for (const event of events) {
        expect(event.batchId).toBeNull();
        // a failed request says nothing about the event, so it is not counted as a rejection
        expect(event.attemptCount).toBe(0);
        // they wait before being regrouped, instead of being resent at once
        expect(event.nextAttemptAt).toBeGreaterThan(Date.now());
      }

      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storage.getEarliestRetryAt()).not.toBeNull();
    });
  });

  describe("getEarliestRetryAt", () => {
    const waitingEvent = (eventId: string, nextAttemptAt: number): StoredEvent => ({
      websiteId: WEBSITE_ID,
      eventId,
      batchId: null,
      payload: makeEvent(eventId),
      createdAt: Date.now(),
      attemptCount: 1,
      nextAttemptAt
    });

    const waitingBatch = (batchId: string, nextAttemptAt: number): StoredBatch => ({
      batchId,
      websiteId: WEBSITE_ID,
      eventIds: [],
      status: "retry",
      attemptCount: 1,
      createdAt: Date.now(),
      nextAttemptAt
    });

    it("is null when nothing is waiting for a retry", async () => {
      await storage.createBatch(await addEvents("e1"));
      await addEvents("e2");

      expect(await storage.getEarliestRetryAt()).toBeNull();
    });

    it("is the soonest retry time among waiting events and batches, ignoring ones already due", async () => {
      useFakeClock();
      const now = Date.now();
      await putRaw(db, "events", waitingEvent("due-already", now - 1_000));
      await putRaw(db, "events", waitingEvent("event-in-30s", now + 30_000));
      await putRaw(db, "events", waitingEvent("event-in-20s", now + 20_000));
      await putRaw(db, "batches", waitingBatch("batch-in-10s", now + 10_000));

      expect(await storage.getEarliestRetryAt()).toBe(now + 10_000);

      advanceClock(15_000);

      expect(await storage.getEarliestRetryAt()).toBe(now + 20_000);
    });
  });

  describe("pruneExpired", () => {
    beforeEach(useFakeClock);

    it("deletes events older than the max age and keeps recent ones", async () => {
      await storage.addEvent(makeEvent("old"));
      advanceClock(DAY_MS + 1_000);
      await storage.addEvent(makeEvent("recent"));

      const removed = await storage.pruneExpired(DAY_MS);

      expect(removed).toBe(1);
      expect((await storedEvents(db)).map((e) => e.eventId)).toEqual(["recent"]);
    });

    it("keeps an event that is exactly as old as the limit", async () => {
      await storage.addEvent(makeEvent("e1"));

      advanceClock(DAY_MS);
      expect(await storage.pruneExpired(DAY_MS)).toBe(0);

      advanceClock(1);
      expect(await storage.pruneExpired(DAY_MS)).toBe(1);
    });

    it("removes a batch once all of its events have expired", async () => {
      await storage.createBatch(await addEvents("e1", "e2", "e3"));

      advanceClock(DAY_MS + 1_000);
      await storage.pruneExpired(DAY_MS);

      expect(await storedEvents(db)).toHaveLength(0);
      expect(await storedBatches(db)).toHaveLength(0);
    });

    it("keeps a batch that still has an unexpired event", async () => {
      await storage.addEvent(makeEvent("old"));
      advanceClock(DAY_MS + 1_000);
      await storage.addEvent(makeEvent("recent"));
      await storage.createBatch(await storage.getPendingEvents());

      await storage.pruneExpired(DAY_MS);

      const [batch] = await storedBatches(db);
      expect((await storage.getBatchEvents(batch.batchId)).map((e) => e.eventId)).toEqual([
        "recent"
      ]);
    });
  });

  describe("event cap", () => {
    /** Stores MAX_STORED_EVENTS events, each one millisecond newer than the last. */
    const fillToCap = async () => {
      for (let i = 1; i <= MAX_STORED_EVENTS; i++) {
        await storage.addEvent(makeEvent(`event-${i}`));
        advanceClock(1);
      }
    };

    it("keeps every event while the cap is not exceeded", async () => {
      useFakeClock();

      await fillToCap();

      expect(await storedEvents(db)).toHaveLength(MAX_STORED_EVENTS);
    });

    it("trims down to TRIM_TO once the cap is exceeded, and returns how many it removed", async () => {
      useFakeClock();
      await fillToCap();

      const removed = await storage.addEvent(makeEvent("event-new"));

      expect(removed).toBe(MAX_STORED_EVENTS + 1 - TRIM_TO);
      expect(await storedEvents(db)).toHaveLength(TRIM_TO);
    });

    it("removes the oldest events and keeps the newest", async () => {
      useFakeClock();
      await fillToCap();

      const removed = await storage.addEvent(makeEvent("event-new"));

      const ids = (await storedEvents(db)).map((event) => event.eventId);
      expect(ids).not.toContain("event-1");
      expect(ids).not.toContain(`event-${removed}`); // the newest one that was removed
      expect(ids).toContain(`event-${removed + 1}`); // the oldest one that was kept
      expect(ids).toContain("event-new");
    });

    it("does not clean up again until the cap is exceeded again", async () => {
      useFakeClock();
      await fillToCap();
      await storage.addEvent(makeEvent("event-new-1"));
      advanceClock(1);

      const removed = await storage.addEvent(makeEvent("event-new-2"));

      expect(removed).toBe(0);
      expect(await storedEvents(db)).toHaveLength(TRIM_TO + 1);
    });

    it("also removes old events that are already in a batch", async () => {
      useFakeClock();
      await fillToCap();
      const oldest = (await storedEvents(db)).filter((event) =>
        Array.from({ length: 10 }, (_, i) => `event-${i + 1}`).includes(event.eventId)
      );
      const batch = await storage.createBatch(oldest);

      await storage.addEvent(makeEvent("event-new"));

      expect(await storage.getBatchEvents(batch.batchId)).toEqual([]);
    });
  });
});
