import type { TrackEventBatchResponse } from "@doem/shared";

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

export interface StoredEvent {
  websiteId: string;
  eventId: string;
  batchId: string | null;
  payload: TrackEvent;
  createdAt: number;
  /** Times the backend has rejected this event as retryable. Missing on events stored before retries existed. */
  attemptCount?: number;
  /** Do not send before this time (ms since epoch). Missing or null means due now. */
  nextAttemptAt?: number | null;
}

export type BatchStatus = "pending" | "sending" | "retry";

export interface StoredBatch {
  batchId: string;
  websiteId: string;
  eventIds: string[];
  status: BatchStatus;
  attemptCount: number;
  createdAt: number;
  nextAttemptAt: number | null;
}

/** The backend's verdict for a single event of a batch. */
export type EventResult = TrackEventBatchResponse["result"][number];

export interface DroppedEvent {
  eventId: string;
  cause: "non_retryable" | "attempts_exhausted";
  code?: string;
  reason?: string;
}

export interface AcknowledgeSummary {
  dropped: DroppedEvent[];
  /** Events returned to pending with a retry time. */
  retried: number;
}
