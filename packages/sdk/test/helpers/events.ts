import type { TrackEvent } from "../../src/types";

export const WEBSITE_ID = "site-1";

/** A minimal valid event. Pass the id you want to see in assertions, e.g. `event-1`. */
export const makeEvent = (eventId: string, overrides: Partial<TrackEvent> = {}): TrackEvent => ({
  eventId,
  websiteId: WEBSITE_ID,
  visitorId: "visitor-1",
  sessionId: "session-1",
  eventName: "test_event",
  url: "https://example.com/",
  timestamp: Date.now(),
  ...overrides
});

/** `count` events with ids `event-<start>`, `event-<start + 1>`, ... */
export const makeEvents = (count: number, start = 1): TrackEvent[] =>
  Array.from({ length: count }, (_, i) => makeEvent(`event-${start + i}`));
