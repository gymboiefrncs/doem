import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackEvent } from "../../src/types";
import { createTransport, TransportError } from "../../src/transport";
import { errorResponse, jsonResponse } from "../helpers/http";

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
  const transport = createTransport({ apiUrl });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs events as JSON to the events endpoint", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ result: [] }));

    await transport.send([event]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(`${apiUrl}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: [event] }),
      signal: expect.any(AbortSignal)
    });
  });

  it("returns the backend's per-event results", async () => {
    const body = {
      received: 1,
      accepted: 1,
      rejected: 0,
      result: [{ eventId: event.eventId, status: "accepted" }]
    };
    fetchMock.mockResolvedValue(jsonResponse(body));

    await expect(transport.send([event])).resolves.toEqual(body);
  });

  it("throws with the status code and body when the server responds with an error", async () => {
    fetchMock.mockResolvedValue(errorResponse(500, "Internal server error"));

    await expect(transport.send([event])).rejects.toThrow(
      "Failed to send batch: 500 - Internal server error"
    );
  });

  it("passes a network failure through as it is, not as a TransportError", async () => {
    const networkError = new TypeError("fetch failed");
    fetchMock.mockRejectedValue(networkError);

    const error = await transport.send([event]).catch((e: unknown) => e);

    expect(error).toBe(networkError);
    expect(error).not.toBeInstanceOf(TransportError);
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
    fetchMock.mockResolvedValue(errorResponse(status));

    const error = await transport.send([event]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TransportError);
    expect((error as TransportError).status).toBe(status);
    expect((error as TransportError).isPermanent).toBe(isPermanent);
  });
});
