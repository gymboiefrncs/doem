import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { createStorage } from "../../src/storage";
import { createBatcher } from "../../src/batcher";
import { createTransport } from "../../src/transport";
import type { TrackEvent } from "../../src/types";
import { makeEvent, makeEvents } from "../helpers/events";
import { errorResponse, jsonResponse } from "../helpers/http";
import {
  discardDatabase,
  openCleanDatabase,
  storedBatches,
  storedEvents
} from "../helpers/indexeddb";

const API_URL = "http://localhost:3000/api/v1";
const DAY_MS = 24 * 60 * 60 * 1000;

let db: IDBDatabase;
let storage: ReturnType<typeof createStorage>;
let batcher: ReturnType<typeof createBatcher>;

const fetchMock = vi.fn();

/** Only the timers the batcher uses are faked. IndexedDB keeps running on real ones. */
const useFakeClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

/** The events carried by the n-th request sent to the backend (0-based). */
const sentEvents = (call: number): TrackEvent[] =>
  JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string).events;

const sentEventIds = (call: number) => sentEvents(call).map((event) => event.eventId);

const addEvents = async (events: TrackEvent[]) => {
  for (const event of events) await batcher.addEvent(event);
};

/** Ten events are exactly one batch, so adding them makes the batcher send right away. */
const fillBatch = (start = 1) => addEvents(makeEvents(10, start));

const successResponse = (events: TrackEvent[]) => ({
  received: events.length,
  accepted: events.length,
  rejected: 0,
  result: events.map((event) => ({
    eventId: event.eventId,
    status: "accepted" as const
  }))
});

type ResultOverride = (event: TrackEvent) => Record<string, unknown> | null;

/** Responds 202-style, letting a test decide per event whether it is accepted or rejected. */
const respondWith = (override: ResultOverride) => async (_url: unknown, init?: RequestInit) => {
  const events = JSON.parse(init?.body as string).events as TrackEvent[];
  const result = events.map(
    (event) => override(event) ?? { eventId: event.eventId, status: "accepted" }
  );
  const rejected = result.filter((r) => r.status === "rejected").length;

  return jsonResponse({
    received: events.length,
    accepted: events.length - rejected,
    rejected,
    result
  });
};

const rejection = (eventId: string, extra: Record<string, unknown> = {}) => ({
  eventId,
  status: "rejected",
  code: "WEBSITE_NOT_FOUND",
  retryable: false,
  reason: "Website not found.",
  ...extra
});

/**
 * Moves the fake clock forward in small steps until `done` is true. IndexedDB work finishes on
 * real macrotasks, so each step also yields to the real event loop before checking again.
 */
const advanceClockUntil = async (done: () => Promise<boolean>, stepMs = 1000, maxSteps = 60) => {
  for (let step = 0; step < maxSteps; step++) {
    if (await done()) return;
    await vi.advanceTimersByTimeAsync(stepMs);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("condition not reached while advancing the fake clock");
};

describe("batcher", () => {
  beforeEach(async () => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (_url, init) => {
      const events = JSON.parse((init as RequestInit).body as string).events as TrackEvent[];
      return jsonResponse(successResponse(events));
    });
    vi.stubGlobal("fetch", fetchMock);

    db = await openCleanDatabase();
    storage = createStorage(db);
    batcher = createBatcher(storage, createTransport({ apiUrl: API_URL }));
  });

  afterEach(async () => {
    // let a flush that a timer started finish its IndexedDB work before the database is closed,
    // while a fake clock (if any) is still installed so it cannot arm a real timer
    for (let i = 0; i < 20; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    await discardDatabase(db);
  });

  it("sends a batch as soon as 10 events are pending, and deletes the accepted events", async () => {
    const events = makeEvents(10);

    await addEvents(events);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentEventIds(0).sort()).toEqual(events.map((event) => event.eventId).sort());
    expect(await storedEvents(db)).toEqual([]);
    expect(await storedBatches(db)).toEqual([]);
  });

  it("sends pending events after the 5 second timer", async () => {
    useFakeClock();

    await batcher.addEvent(makeEvent("event-1"));

    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);

    await vi.waitFor(async () => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storage.getPendingBatches()).toHaveLength(0);
    });
    expect(sentEventIds(0)).toEqual(["event-1"]);
  });

  describe("retrying a failed request", () => {
    beforeEach(() => {
      useFakeClock();
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("records the failure and schedules a retry with a backoff", async () => {
      fetchMock.mockImplementation(async () => errorResponse(503));

      await fillBatch();

      const [batch] = await storedBatches(db);
      expect(batch.status).toBe("retry");
      expect(batch.attemptCount).toBe(1);

      // first backoff is 5s +-20%
      const wait = batch.nextAttemptAt! - Date.now();
      expect(wait).toBeGreaterThanOrEqual(4000);
      expect(wait).toBeLessThanOrEqual(6000);

      // not due yet, so it is not offered for sending, but a retry is scheduled
      expect(await storage.getPendingBatches()).toHaveLength(0);
      expect(await storage.getEarliestRetryAt()).toBe(batch.nextAttemptAt);

      // the events stay in the batch
      expect(await storage.getBatchEvents(batch.batchId)).toHaveLength(10);
    });

    it("retries by itself after the backoff, and not before", async () => {
      fetchMock.mockImplementationOnce(async () => errorResponse(503));

      await fillBatch();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // shorter than the smallest possible backoff (4s)
      await vi.advanceTimersByTimeAsync(3000);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // past the largest possible backoff (6s), with no new track() call
      await vi.advanceTimersByTimeAsync(3500);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

      await vi.waitFor(async () => {
        expect(await storedBatches(db)).toHaveLength(0);
        expect(await storedEvents(db)).toHaveLength(0);
      });
    });

    it("waits longer after each failure", async () => {
      fetchMock.mockImplementation(async () => errorResponse(503));

      await fillBatch();

      const [first] = await storedBatches(db);
      expect(first.nextAttemptAt! - Date.now()).toBeLessThanOrEqual(6000);

      await vi.advanceTimersByTimeAsync(6500);
      await vi.waitFor(async () => {
        const [second] = await storedBatches(db);
        expect(second.attemptCount).toBe(2);
      });

      // second backoff is 10s +-20%, minus a little fake time that has passed since
      const [second] = await storedBatches(db);
      const secondWait = second.nextAttemptAt! - Date.now();
      expect(secondWait).toBeGreaterThanOrEqual(7000);
      expect(secondWait).toBeLessThanOrEqual(12000);
    });

    it("handles a network error the same way as a failed response", async () => {
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      await fillBatch();

      const [batch] = await storedBatches(db);
      expect(batch.status).toBe("retry");
      expect(batch.attemptCount).toBe(1);
      expect(batch.nextAttemptAt).toBeGreaterThan(Date.now());
    });

    it("does not resend a waiting batch when new events trigger a flush", async () => {
      fetchMock.mockImplementation(async () => errorResponse(503));

      await fillBatch();
      await fillBatch(11);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(sentEventIds(1)).not.toContain("event-1");

      // the retry for the first batch is still scheduled
      expect(await storage.getEarliestRetryAt()).not.toBeNull();
    });
  });

  describe("rejected events", () => {
    beforeEach(() => {
      useFakeClock();
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    it("drops an event rejected as not retryable, logs it, and never resends it", async () => {
      fetchMock.mockImplementation(
        respondWith((event) => (event.eventId === "event-2" ? rejection(event.eventId) : null))
      );

      await fillBatch();

      expect(await storedEvents(db)).toEqual([]);
      expect(await storage.getEarliestRetryAt()).toBeNull();
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("event-2"));
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("WEBSITE_NOT_FOUND"));

      await vi.advanceTimersByTimeAsync(60_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("requeues a retryable rejection with a future retry time", async () => {
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2" ? rejection(event.eventId, { retryable: true }) : null
        )
      );

      await fillBatch();

      // not due yet, so it is not offered for batching
      expect(await storage.getPendingEvents()).toHaveLength(0);

      const retryAt = await storage.getEarliestRetryAt();
      expect(retryAt).not.toBeNull();
      expect(retryAt! - Date.now()).toBeGreaterThan(0);

      const stored = await storedEvents(db);
      expect(stored).toHaveLength(1);
      expect(stored[0].eventId).toBe("event-2");
      expect(stored[0].batchId).toBeNull();
      expect(stored[0].attemptCount).toBe(1);
    });

    it("resends a retryable rejection once its retry time has passed", async () => {
      let calls = 0;
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2" && calls++ === 0
            ? rejection(event.eventId, { retryable: true })
            : null
        )
      );

      await fillBatch();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // first backoff is 5s +-20%, so 6s always covers it
      await vi.advanceTimersByTimeAsync(6000);

      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(sentEventIds(1)).toEqual(["event-2"]);

      await vi.waitFor(async () => {
        expect(await storage.getPendingEvents()).toHaveLength(0);
        expect(await storage.getEarliestRetryAt()).toBeNull();
      });
    });

    it("drops an event after it has been rejected as retryable too many times", async () => {
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2" ? rejection(event.eventId, { retryable: true }) : null
        )
      );

      await fillBatch();

      // sends: the full batch, then two retries of event-2 alone
      await advanceClockUntil(async () => (await storedEvents(db)).length === 0);

      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("retry limit reached"));
    });

    it("treats a rejection without a retryable flag as retryable", async () => {
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2"
            ? { eventId: event.eventId, status: "rejected", reason: "from an older backend" }
            : null
        )
      );

      await fillBatch();

      expect(await storage.getEarliestRetryAt()).not.toBeNull();
      expect(await storedEvents(db)).toHaveLength(1);
    });

    it("drops a batch whose events are all gone instead of keeping it", async () => {
      for (const id of ["event-1", "event-2"]) await storage.addEvent(makeEvent(id));
      await storage.createBatch(await storage.getPendingEvents());

      // the events vanish, as they would if the storage cap deleted them
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("events", "readwrite");
        tx.objectStore("events").clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      await batcher.flush();

      expect(await storedBatches(db)).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("failed requests", () => {
    beforeEach(() => {
      useFakeClock();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it.each([400, 401, 404, 413])("drops the whole batch on a %i response", async (status) => {
      fetchMock.mockImplementation(async () => errorResponse(status));

      await fillBatch();

      expect(await storage.getPendingBatches()).toHaveLength(0);
      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storedEvents(db)).toHaveLength(0);
    });

    it.each([408, 429, 500, 503])("keeps the batch on a %i response", async (status) => {
      fetchMock.mockImplementation(async () => errorResponse(status));

      await fillBatch();

      const batches = await storedBatches(db);
      expect(batches).toHaveLength(1);
      expect(await storage.getBatchEvents(batches[0].batchId)).toHaveLength(10);
    });
  });

  it("sends at most 3 requests at the same time", async () => {
    let activeRequests = 0;
    let maxConcurrentRequests = 0;

    const releaseRequests: Array<() => void> = [];

    fetchMock.mockImplementation(async (_url, init) => {
      const events = JSON.parse((init as RequestInit).body as string).events as TrackEvent[];

      activeRequests++;
      maxConcurrentRequests = Math.max(maxConcurrentRequests, activeRequests);

      await new Promise<void>((resolve) => {
        releaseRequests.push(resolve);
      });

      activeRequests--;

      return jsonResponse(successResponse(events));
    });

    // 31 stored events plus the one added below make four batches: three full ones and one of two
    for (const event of makeEvents(31)) await storage.addEvent(event);

    const flushPromise = batcher.addEvent(makeEvent("event-32"));

    // wait until all three workers have started.
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    expect(maxConcurrentRequests).toBe(3);

    // release one request so another worker can take the fourth batch.
    releaseRequests.shift()?.();

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    for (const release of releaseRequests) {
      release();
    }

    await flushPromise;

    expect(maxConcurrentRequests).toBe(3);
    expect(await storage.getPendingEvents()).toHaveLength(0);
    expect(await storage.getPendingBatches()).toHaveLength(0);
  });

  it("drops events that expired while waiting instead of sending them", async () => {
    useFakeClock();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await storage.addEvent(makeEvent("event-1"));
    vi.setSystemTime(Date.now() + DAY_MS + 1000);
    await batcher.addEvent(makeEvent("event-2"));

    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(sentEventIds(0)).toEqual(["event-2"]);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("older than the retention limit")
    );
  });
});
