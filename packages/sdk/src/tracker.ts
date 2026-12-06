import { createBatcher } from "./batcher";
import { getOrCreateSession } from "./session";

const MAX_EVENT_SIZE = 5 * 1024; // 5kb

const isTooLarge = (event: TrackEvent): boolean => {
  try {
    return new TextEncoder().encode(JSON.stringify(event)).length > MAX_EVENT_SIZE;
  } catch {
    return true; // cant serialize the event, treat it as too large
  }
};

export interface TrackEvent {
  eventId: string;
  websiteId: string;
  visitorId: string;
  sessionId: string;
  eventName: string;
  properties?: Record<string, unknown>;
  url: string;
  title?: string;
  referrer?: string;
  timestamp: number;
}

interface TrackerConfig {
  websiteId: string;
  batcher: ReturnType<typeof createBatcher>;
  visitorId: string;
}

export const createTracker = async ({ websiteId, batcher, visitorId }: TrackerConfig) => {
  const createEvent = (eventName: string, properties?: Record<string, unknown>): TrackEvent => {
    const session = getOrCreateSession(websiteId);

    return {
      eventId: crypto.randomUUID(),
      websiteId: websiteId,
      visitorId,
      sessionId: session.sessionId,
      eventName,
      properties,
      url: window.location.href,
      title: document.title,
      referrer: document.referrer || undefined,
      timestamp: Date.now()
    };
  };

  const track = (eventName: string, properties?: Record<string, unknown>): TrackEvent => {
    const event = createEvent(eventName, properties);

    if (isTooLarge(event)) {
      console.error(
        `[DOEM] Event "${eventName}" is too large to send. Max size is ${MAX_EVENT_SIZE} bytes.`
      );
      /**
       * dropped, not queued
       * still returnthe event so track() always returns TrackEvent
       */
      return event;
    }

    batcher.addEvent(event).catch((error) => {
      console.error("[DOEM] Failed to add event to batcher:", error);
    });
    return event;
  };

  const trackPageView = (properties?: Record<string, unknown>): TrackEvent => {
    return track("page_view", properties);
  };

  return {
    track,
    trackPageView
  };
};
