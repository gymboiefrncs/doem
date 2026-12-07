/** An analytics event as it is built by the tracker and sent to the backend. */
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
