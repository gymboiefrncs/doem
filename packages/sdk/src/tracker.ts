import type { Batcher } from "./batcher";
import { getOrCreateSession } from "./session";
import type { TrackEvent } from "./types";

const MAX_EVENT_SIZE = 5 * 1024; // 5kb

const isTooLarge = (event: TrackEvent): boolean => {
  try {
    return new TextEncoder().encode(JSON.stringify(event)).length > MAX_EVENT_SIZE;
  } catch {
    return true; // can't serialize the event, treat it as too large
  }
};

interface TrackerConfig {
  websiteId: string;
  batcher: Batcher;
  visitorId: string;
}

export const createTracker = ({ websiteId, batcher, visitorId }: TrackerConfig) => {
  const send = (eventName: string, properties?: Record<string, unknown>, referrer?: string) => {
    const createEvent = (): TrackEvent => {
      const session = getOrCreateSession(websiteId);

      return {
        eventId: crypto.randomUUID(),
        websiteId,
        visitorId,
        sessionId: session.sessionId,
        eventName,
        properties,
        url: window.location.href,
        title: document.title,
        referrer: referrer ?? (document.referrer || undefined),
        timestamp: Date.now()
      };
    };

    return createEvent();
  };

  const track = (eventName: string, properties?: Record<string, unknown>): TrackEvent => {
    const event = send(eventName, properties);
    if (isTooLarge(event)) {
      console.error(
        `[DOEM] Event "${eventName}" is too large to send. Max size is ${MAX_EVENT_SIZE} bytes.`
      );
      // Dropped, not queued. The event is still returned so track() always returns a TrackEvent.
      return event;
    }

    batcher.addEvent(event).catch((error) => {
      console.error("[DOEM] Failed to add event to batcher:", error);
    });
    return event;
  };

  const pageView = (referrer?: string): TrackEvent => {
    const event = send("page_view", undefined, referrer);
    batcher.addEvent(event).catch((error) => {
      console.error("[DOEM] Failed to add page view event to batcher:", error);
    });

    return event;
  };

  return {
    track,
    pageView
  };
};
