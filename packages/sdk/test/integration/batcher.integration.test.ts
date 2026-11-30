import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { createStorage } from "../../src/storage";
import { createBatcher } from "../../src/batcher";
import { TrackEvent } from "../../src/tracker";
import { openDatabase } from "../../src/idb";
import { createTransport } from "../../src/transport";
import type { StoredEvent } from "../../src/types";

const API_URL = "http://localhost:3000/api/v1";
const DB_NAME = "doem_sdk";

let db: IDBDatabase;
let storage: ReturnType<typeof createStorage>;
let batcher: ReturnType<typeof createBatcher>;

const fetchMock = vi.fn();

const makeEvent = (index: number): TrackEvent => ({
  eventId: `event-${index}`,
  websiteId: "site-1",
  visitorId: "visitor-1",
  sessionId: "session-1",
  eventName: `event_${index}`,
  properties: { index },
  url: "https://example.com",
  title: "Test Page",
  timestamp: Date.now()
});

const successResponse = (events: TrackEvent[]) => ({
  received: events.length,
  accepted: events.length,
  rejected: 0,
  result: events.map((event) => ({
    eventId: event.eventId,
    status: "accepted" as const
  }))
});

const jsonResponse = (body: unknown) =>
  ({
    ok: true,
    status: 200,
    json: async () => body
  }) as Response;

const errorResponse = (status: number) =>
  ({
    ok: false,
    status,
    text: async () => `error ${status}`
  }) as Response;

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

/** Every event row left in IndexedDB, whatever its state. */
const storedEvents = () =>
  new Promise<StoredEvent[]>((resolve, reject) => {
    const request = db.transaction("events", "readonly").objectStore("events").getAll();
    request.onsuccess = () => resolve(request.result as StoredEvent[]);
    request.onerror = () => reject(request.error);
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

const deleteDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });

describe("Batcher Integration", () => {
  beforeEach(async () => {
    fetchMock.mockReset();

    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse((init as RequestInit).body as string);
      const events = body.events as TrackEvent[];

      return jsonResponse(successResponse(events));
    });

    vi.stubGlobal("fetch", fetchMock);
    db = await openDatabase();
    storage = createStorage(db);

    const transport = createTransport({ apiUrl: API_URL });
    batcher = createBatcher(storage, transport);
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

    db.close();
    await deleteDatabase();
  });

  // todo: write test cases
  it("send a batch when the pending event count reaches 10", async () => {
    for (let i = 0; i < 10; i++) {
      await batcher.addEvent(makeEvent(i));
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0];

    const body = JSON.parse((init as RequestInit).body as string);
    expect(await storage.getPendingEvents()).toHaveLength(0);
    expect(await storage.getPendingBatches()).toHaveLength(0);
  });

  it("sends pending events after 5 second timer", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "Date"]
    });

    await batcher.addEvent(makeEvent(1));

    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);

    await vi.waitFor(async () => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storage.getPendingBatches()).toHaveLength(0);
    });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);

    expect(body.events).toHaveLength(1);
  });

  describe("rejected events", () => {
    const fillBatch = async () => {
      for (let i = 1; i <= 10; i++) {
        await batcher.addEvent(makeEvent(i));
      }
    };

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    it("deletes accepted events and drops events rejected as not retryable", async () => {
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2" ? rejection(event.eventId, { retryable: false }) : null
        )
      );

      await fillBatch();

      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storage.getEarliestRetryAt()).toBeNull();
      expect(await storage.getPendingBatches()).toHaveLength(0);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("event-2"));
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("WEBSITE_NOT_FOUND"));
    });

    it("does not resend an event that was rejected as not retryable", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      fetchMock.mockImplementation(respondWith((event) => rejection(event.eventId)));

      await fillBatch();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("requeues a retryable rejection with a future retry time", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2"
            ? rejection(event.eventId, { code: "WEBSITE_NOT_FOUND", retryable: true })
            : null
        )
      );

      await fillBatch();

      // not due yet, so it is not offered for batching
      expect(await storage.getPendingEvents()).toHaveLength(0);

      const retryAt = await storage.getEarliestRetryAt();
      expect(retryAt).not.toBeNull();
      expect(retryAt! - Date.now()).toBeGreaterThan(0);

      const [stored] = await storedEvents();
      expect(await storedEvents()).toHaveLength(1);
      expect(stored.eventId).toBe("event-2");
      expect(stored.batchId).toBeNull();
      expect(stored.attemptCount).toBe(1);
    });

    it("resends a retryable rejection once its retry time has passed", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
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
      const body = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
      expect(body.events.map((e: TrackEvent) => e.eventId)).toEqual(["event-2"]);

      await vi.waitFor(async () => {
        expect(await storage.getPendingEvents()).toHaveLength(0);
        expect(await storage.getEarliestRetryAt()).toBeNull();
      });
    });

    it("drops an event after it has been rejected as retryable too many times", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2" ? rejection(event.eventId, { retryable: true }) : null
        )
      );

      await fillBatch();

      // sends: the full batch, then two retries of event-2 alone
      await advanceClockUntil(async () => (await storedEvents()).length === 0);

      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("retry limit reached"));
    });

    it("treats a rejection without a retryable flag as retryable", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      fetchMock.mockImplementation(
        respondWith((event) =>
          event.eventId === "event-2"
            ? { eventId: event.eventId, status: "rejected", reason: "from an older backend" }
            : null
        )
      );

      await fillBatch();

      expect(await storage.getEarliestRetryAt()).not.toBeNull();
      expect(await storedEvents()).toHaveLength(1);
    });
  });

  describe("failed requests", () => {
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it.each([400, 401, 404, 413])("drops the whole batch on a %i response", async (status) => {
      fetchMock.mockImplementation(async () => errorResponse(status));

      for (let i = 0; i < 10; i++) {
        await batcher.addEvent(makeEvent(i));
      }

      expect(await storage.getPendingBatches()).toHaveLength(0);
      expect(await storage.getPendingEvents()).toHaveLength(0);
      expect(await storedEvents()).toHaveLength(0);
    });

    it.each([408, 429, 500, 503])("keeps the batch on a %i response", async (status) => {
      fetchMock.mockImplementation(async () => errorResponse(status));

      for (let i = 0; i < 10; i++) {
        await batcher.addEvent(makeEvent(i));
      }

      const batches = await storage.getPendingBatches();
      expect(batches).toHaveLength(1);
      expect(await storage.getBatchEvents(batches[0].batchId)).toHaveLength(10);
    });
  });

  it("keeps a batch pending when the network request fails", async () => {
    fetchMock.mockImplementationOnce(
      async () =>
        ({
          ok: false,
          status: 500,
          text: async () => "Internal Server Error"
        }) as Response
    );

    for (let i = 0; i < 10; i++) {
      await batcher.addEvent(makeEvent(i));
    }

    const pendingBatches = await storage.getPendingBatches();
    expect(pendingBatches).toHaveLength(1);
    expect(pendingBatches[0].status).toBe("pending");

    const batchEvents = await storage.getBatchEvents(pendingBatches[0].batchId);
    expect(batchEvents).toHaveLength(10);
  });

  it("processes batches with a maximum of 3 concurrent requests", async () => {
    let activeRequests = 0;
    let maxConcurrentRequests = 0;

    const releaseRequests: Array<() => void> = [];

    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse((init as RequestInit).body as string);
      const events = body.events as TrackEvent[];

      activeRequests++;
      maxConcurrentRequests = Math.max(maxConcurrentRequests, activeRequests);

      await new Promise<void>((resolve) => {
        releaseRequests.push(resolve);
      });

      activeRequests--;

      return jsonResponse(successResponse(events));
    });

    for (let i = 0; i < 31; i++) {
      await storage.addEvent(makeEvent(i));
    }

    const flushPromise = batcher.addEvent(makeEvent(31));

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
});
