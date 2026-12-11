import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initialize } from "../../src/client";

// Everything that touches the network or IndexedDB is stubbed. What is left running for real is
// the part under test here: client -> tracker -> session and visitor ids in localStorage.
vi.mock("../../src/idb", () => ({
  openDatabase: vi.fn().mockResolvedValue({})
}));

vi.mock("../../src/storage", () => ({
  createStorage: vi.fn(() => ({ resetSendingBatch: vi.fn().mockResolvedValue(undefined) }))
}));

vi.mock("../../src/transport", () => ({
  createTransport: vi.fn(() => ({}))
}));

vi.mock("../../src/batcher", () => ({
  createBatcher: vi.fn(() => ({
    addEvent: vi.fn().mockResolvedValue(undefined),
    flush: vi.fn().mockResolvedValue(undefined)
  }))
}));

const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;

const advanceTime = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("SDK integration", () => {
  // every client registers page listeners, so each one is destroyed after its test
  const started: Awaited<ReturnType<typeof initialize>>[] = [];
  const start = async (websiteId: string) => {
    const client = await initialize({ websiteId });
    started.push(client);
    return client;
  };

  beforeEach(() => {
    localStorage.clear();

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

    document.title = "Test Page";
  });

  afterEach(() => {
    for (const client of started.splice(0)) client.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps the same visitor and session across events and re-initialization", async () => {
    const client1 = await start("site-1");
    const first = client1.track("first");

    advanceTime(FIVE_MINUTES_MS);

    const client2 = await start("site-1");
    const second = client2.track("second");

    expect(second.visitorId).toBe(first.visitorId);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.eventId).not.toBe(first.eventId);
  });

  it("starts a new session after inactivity but keeps the visitor", async () => {
    const client = await start("site-1");
    const first = client.track("first");

    advanceTime(SESSION_TIMEOUT_MS + 1);

    const second = client.track("second");

    expect(second.visitorId).toBe(first.visitorId);
    expect(second.sessionId).not.toBe(first.sessionId);
  });

  it("keeps visitors and sessions separate per website", async () => {
    const client1 = await start("site-1");
    const client2 = await start("site-2");

    const a = client1.track("a");
    const b = client2.track("b");

    expect(a.visitorId).not.toBe(b.visitorId);
    expect(a.sessionId).not.toBe(b.sessionId);
  });
});
