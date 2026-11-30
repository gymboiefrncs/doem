import type { TrackEventBatchResponse } from "../../shared/src/index";
import type { TrackEvent } from "./tracker";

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

export interface StoredBatch {
  batchId: string;
  websiteId: string;
  eventIds: string[];
  status: "pending" | "sending" | "retry";
  attemptCount: number;
  createdAt: number;
  nextAttemptAt: number | null;
}

export type result = TrackEventBatchResponse["result"][number];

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
