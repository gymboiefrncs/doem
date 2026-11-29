import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { createStorage } from "../../src/storage";
import { createBatcher } from "../../src/batcher";
import { TrackEvent } from "../../src/tracker";
import { openDatabase } from "../../src/idb";
import { createTransport } from "../../src/transport";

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

  it("deletes accepted events and requeues rejected events", async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse((init as RequestInit).body as string);
      const events = body.events as TrackEvent[];

      return jsonResponse({
        received: events.length,
        accepted: events.length - 1,
        rejected: 1,
        result: events.map((event, index) =>
          event.eventId === "event-2"
            ? { eventId: event.eventId, status: "rejected", reason: "invalid event" }
            : { eventId: event.eventId, status: "accepted" }
        )
      });
    });

    await batcher.addEvent(makeEvent(1));
    await batcher.addEvent(makeEvent(2));

    for (let i = 3; i <= 10; i++) {
      await batcher.addEvent(makeEvent(i));
    }

    const pendingEvents = await storage.getPendingEvents();

    expect(pendingEvents).toHaveLength(1);
    expect(pendingEvents[0].eventId).toBe("event-2");
    expect(pendingEvents[0].batchId).toBeNull();

    expect(await storage.getPendingBatches()).toHaveLength(0);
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
