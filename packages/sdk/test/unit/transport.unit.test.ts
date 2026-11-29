import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackEvent } from "../../src/tracker";
import { createTransport } from "../../src/transport";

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
});
