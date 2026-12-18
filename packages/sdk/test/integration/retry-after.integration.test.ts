import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { createBatcher } from "../../src/batcher";
import { MAX_BATCH_SEND_FAILURES, MAX_RETRY_AFTER_MS } from "../../src/retry";
import { createStorage, type EventStorage } from "../../src/storage";
import { createTransport, TransportError } from "../../src/transport";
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

const fetchMock = vi.fn();

describe("Retry-After", () => {
  describe("transport", () => {
    const transport = createTransport({ apiUrl: API_URL });

    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const failWith = async (status: number, headers: Record<string, string> = {}) => {
      fetchMock.mockResolvedValue(errorResponse(status, "nope", headers));
      return (await transport
        .send([makeEvent("event-1")])
        .catch((e: unknown) => e)) as TransportError;
    };

    it.each([
      ["30", 30_000],
      ["1", 1_000],
      ["0", 0],
      ["2.5", 2_500]
    ])("reads %s seconds from a 429 as %i ms", async (header, expectedMs) => {
      const error = await failWith(429, { "Retry-After": header });

      expect(error).toBeInstanceOf(TransportError);
      expect(error.retryAfterMs).toBe(expectedMs);
    });

    it("keeps the 429 as a retryable error", async () => {
      const error = await failWith(429, { "Retry-After": "30" });

      expect(error.status).toBe(429);
      expect(error.isPermanent).toBe(false);
    });

    it("reads it from other failures too, such as a 503", async () => {
      const error = await failWith(503, { "Retry-After": "10" });

      expect(error.retryAfterMs).toBe(10_000);
    });

    it("never reports a negative wait", async () => {
      const error = await failWith(429, { "Retry-After": "-5" });

      expect(error.retryAfterMs).toBe(0);
    });

    it.each([
      ["missing", {}],
      ["empty", { "Retry-After": "" }],
      ["not a number", { "Retry-After": "soon" }],
      ["an HTTP date", { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }]
    ])("is null when the header is %s, so the SDK uses its own backoff", async (_name, headers) => {
      const error = await failWith(429, headers);

      expect(error.retryAfterMs).toBeNull();
    });
  });

  describe("storage", () => {
    let db: IDBDatabase;
    let storage: EventStorage;

    beforeEach(async () => {
      // only Date is faked, so IndexedDB keeps working on real timers
      vi.useFakeTimers({ toFake: ["Date"] });
      db = await openCleanDatabase();
      storage = createStorage(db);
    });

    afterEach(async () => {
      vi.useRealTimers();
      await discardDatabase(db);
    });

    const makeBatch = async () => {
      for (const id of ["e1", "e2", "e3"]) await storage.addEvent(makeEvent(id));
      return storage.createBatch(await storage.getPendingEvents());
    };

    it("waits as long as the server asked when that is longer than its own backoff", async () => {
      const batch = await makeBatch();

      await storage.recordBatchFailure(batch.batchId, 45_000);

      const [stored] = await storedBatches(db);
      expect(stored.nextAttemptAt).toBe(Date.now() + 45_000);
      expect(await storage.getPendingBatches()).toHaveLength(0);
      expect(await storage.getEarliestRetryAt()).toBe(Date.now() + 45_000);
    });

    it("keeps its own backoff when the server asked for less", async () => {
      const batch = await makeBatch();

      await storage.recordBatchFailure(batch.batchId, 1_000);

      // the first backoff is 5s +-20%
      const [stored] = await storedBatches(db);
      const wait = stored.nextAttemptAt! - Date.now();
      expect(wait).toBeGreaterThanOrEqual(4_000);
      expect(wait).toBeLessThanOrEqual(6_000);
    });

    it("uses its own backoff when the server gave no Retry-After", async () => {
      const batch = await makeBatch();

      await storage.recordBatchFailure(batch.batchId, null);

      const [stored] = await storedBatches(db);
      const wait = stored.nextAttemptAt! - Date.now();
      expect(wait).toBeGreaterThanOrEqual(4_000);
      expect(wait).toBeLessThanOrEqual(6_000);
    });

    it("never waits longer than the cap, however long the server asked", async () => {
      const batch = await makeBatch();

      await storage.recordBatchFailure(batch.batchId, 24 * 60 * 60 * 1000);

      const [stored] = await storedBatches(db);
      expect(stored.nextAttemptAt).toBe(Date.now() + MAX_RETRY_AFTER_MS);
    });

    it("also holds back the events when the batch is dissolved after too many failures", async () => {
      const batch = await makeBatch();

      for (let i = 1; i < MAX_BATCH_SEND_FAILURES; i++) {
        await storage.recordBatchFailure(batch.batchId, null);
      }
      await storage.recordBatchFailure(batch.batchId, 45_000);

      expect(await storedBatches(db)).toHaveLength(0);
      const events = await storedEvents(db);
      expect(events).toHaveLength(3);
      for (const event of events) {
        expect(event.batchId).toBeNull();
        expect(event.nextAttemptAt).toBe(Date.now() + 45_000);
      }
      expect(await storage.getPendingEvents()).toHaveLength(0);
    });
  });

  describe("batcher", () => {
    let db: IDBDatabase;
    let batcher: ReturnType<typeof createBatcher>;
    let storage: EventStorage;

    const acceptEverything = async (_url: unknown, init?: RequestInit) => {
      const events = JSON.parse(init?.body as string).events as TrackEvent[];
      return jsonResponse({
        received: events.length,
        accepted: events.length,
        rejected: 0,
        result: events.map((event) => ({ eventId: event.eventId, status: "accepted" }))
      });
    };

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      vi.spyOn(console, "error").mockImplementation(() => {});
      fetchMock.mockReset();
      fetchMock.mockImplementation(acceptEverything);
      vi.stubGlobal("fetch", fetchMock);

      db = await openCleanDatabase();
      storage = createStorage(db);
      batcher = createBatcher(storage, createTransport({ apiUrl: API_URL }));
    });

    afterEach(async () => {
      // let a flush that a timer started finish before the database is closed
      for (let i = 0; i < 20; i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      vi.clearAllTimers();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      await discardDatabase(db);
    });

    /** Ten events are exactly one batch, so adding them makes the batcher send right away. */
    const fillBatch = async () => {
      for (const event of makeEvents(10)) await batcher.addEvent(event);
    };

    it("does not resend before the time the server asked for, then resends by itself", async () => {
      fetchMock.mockImplementationOnce(async () =>
        errorResponse(429, "Rate limit exceeded", { "Retry-After": "30" })
      );

      await fillBatch();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // its own backoff would have retried within 6s, and it is still waiting well past that
      await vi.advanceTimersByTimeAsync(20_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [batch] = await storedBatches(db);
      expect(batch.status).toBe("retry");
      expect(batch.nextAttemptAt! - Date.now()).toBeGreaterThan(0);

      await vi.advanceTimersByTimeAsync(11_000);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

      await vi.waitFor(async () => {
        expect(await storedBatches(db)).toHaveLength(0);
        expect(await storedEvents(db)).toHaveLength(0);
      });
    });

    it("keeps its own backoff when the 429 has no Retry-After", async () => {
      fetchMock.mockImplementationOnce(async () => errorResponse(429));

      await fillBatch();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // past the largest possible first backoff (6s)
      await vi.advanceTimersByTimeAsync(7_000);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

      // wait for the batcher to finish its IndexedDB work, so it never runs after the test
      await vi.waitFor(async () => {
        expect(await storedBatches(db)).toHaveLength(0);
        expect(await storedEvents(db)).toHaveLength(0);
      });
    });
  });
});
