import type { TrackEvent } from "../types";
import type { TrackEventBatchResponse } from "../../../shared/src";
import type { DroppedEvent } from "../batcher";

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

export interface AcknowledgeSummary {
  dropped: DroppedEvent[];
  /** Events returned to pending with a retry time. */
  retried: number;
}
