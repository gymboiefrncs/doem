import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackEvent } from "../../src/tracker";
import { createTransport, TransportError } from "../../src/transport";

const apiUrl = "http://localhost:3000/api/v1";

const event: TrackEvent = {
  eventId: "event-id",
  websiteId: "test-website-id",
  visitorId: "visitor-id",
  sessionId: "session-id",
  eventName: "button_click",
  properties: { plan: "pro" },
  url: "http://localhost:3000/",
  title: "Test Page",
  referrer: undefined,
  timestamp: 1767225600000
};

describe("createTransport", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs events as JSON to the events endpoint", async () => {
    const events = [event];

    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        received: 1,
        accepted: 1,
        rejected: 0,
        result: [{ eventId: event.eventId, status: "accepted" }]
      })
    });

    const transport = createTransport({ apiUrl });

    await transport.send(events);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(`${apiUrl}/events`, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events })
    });
  });

  it("throws with the status code when the server responds with an error", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: vi.fn().mockResolvedValue("Internal server error")
    });

    const transport = createTransport({ apiUrl });

    await expect(transport.send([event])).rejects.toThrow(
      "Failed to send batch: 500 - Internal server error"
    );
  });

  it("rejects when the network request fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const transport = createTransport({ apiUrl });

    await expect(transport.send([event])).rejects.toThrow("fetch failed");
  });

  it.each([
    [400, true],
    [401, true],
    [403, true],
    [404, true],
    [413, true],
    [422, true],
    [408, false],
    [429, false],
    [500, false],
    [502, false],
    [503, false]
  ])("marks a %i response as permanent: %s", async (status, isPermanent) => {
    fetchMock.mockResolvedValue({
      ok: false,
      status,
      text: vi.fn().mockResolvedValue("nope")
    });

    const transport = createTransport({ apiUrl });
    const error = await transport.send([event]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TransportError);
    expect((error as TransportError).status).toBe(status);
    expect((error as TransportError).isPermanent).toBe(isPermanent);
  });

  it("does not throw a TransportError for a network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const transport = createTransport({ apiUrl });
    const error = await transport.send([event]).catch((e: unknown) => e);

    expect(error).not.toBeInstanceOf(TransportError);
  });
});
