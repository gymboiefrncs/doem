import type { EventStorage } from "./storage";
import type { StoredBatch } from "./storage";
import { TransportError, type Transport } from "./transport";
import type { TrackEvent } from "./types";

export interface DroppedEvent {
  eventId: string;
  cause: "non_retryable" | "attempts_exhausted";
  code?: string;
  reason?: string;
}

export interface SendOptions {
  keepalive?: boolean;
}

const BATCH_SIZE = 10;
const FLUSH_INTERVAL_MS = 5000;
const WORKER_COUNT = 3;

/** Unsent events older than this are deleted. */
const EVENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

const logDropped = (dropped: DroppedEvent[]) => {
  for (const event of dropped) {
    const why =
      event.cause === "attempts_exhausted" ? "retry limit reached" : "rejected, not retryable";
    console.warn(
      `[DOEM] Dropped event ${event.eventId} (${why}): ${event.code ?? "UNKNOWN"}${
        event.reason ? ` - ${event.reason}` : ""
      }`
    );
  }
};

export const createBatcher = (storage: EventStorage, transport: Transport) => {
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let isFlushing = false;
  let lastPrune = 0;

  const clearFlushTimer = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const pruneIfDue = async () => {
    const now = Date.now();
    if (now - lastPrune < PRUNE_INTERVAL_MS) return;
    lastPrune = now;

    try {
      const removed = await storage.pruneExpired(EVENT_TTL_MS);
      if (removed > 0) {
        console.warn(`[DOEM] Dropped ${removed} unsent events older than the retention limit`);
      }
    } catch (error) {
      console.error("[DOEM] Failed to prune expired events", error);
    }
  };

  /**
   * Arms the flush timer for whichever comes first: the regular interval (when events are
   * ready now) or the earliest retry time of a rejected event.
   */
  const scheduleFlush = async (hasReadyEvents: boolean) => {
    if (flushTimer) return;

    const earliestRetryAt = await storage.getEarliestRetryAt();

    // another caller may have armed the timer while we were waiting on storage
    if (flushTimer) return;

    let delay: number | null = hasReadyEvents ? FLUSH_INTERVAL_MS : null;
    if (earliestRetryAt !== null) {
      const untilRetry = Math.max(0, earliestRetryAt - Date.now());
      delay = delay === null ? untilRetry : Math.min(delay, untilRetry);
    }

    if (delay !== null) {
      flushTimer = setTimeout(flush, delay);
    }
  };

  /** Moves every ready event into a batch of at most BATCH_SIZE events. */
  const groupEventsIntoBatches = async () => {
    let pendingEvents = await storage.getPendingEvents();

    while (pendingEvents.length > 0) {
      await storage.createBatch(pendingEvents.slice(0, BATCH_SIZE));
      pendingEvents = await storage.getPendingEvents();
    }
  };

  /** What to do with a batch whose request failed. */
  const handleSendFailure = async (batch: StoredBatch, error: unknown) => {
    // the request itself is wrong (400, 404, ...): resending cannot help, so drop it
    if (error instanceof TransportError && error.isPermanent) {
      console.warn(`[DOEM] Dropping batch, the server refused it: ${error.message}`);
      try {
        await storage.dropBatch(batch.batchId);
        return;
      } catch (dropError) {
        console.error("[DOEM] Failed to drop batch after a permanent failure", dropError);
      }
    }

    console.error("[DOEM] Failed to send batch:", error);
    // record the failure: bumps the attempt count and sets the backoff time
    try {
      const retryAfterMs = error instanceof TransportError ? error.retryAfterMs : null;
      await storage.recordBatchFailure(batch.batchId, retryAfterMs);
    } catch (recordError) {
      console.error("[DOEM] Failed to record the batch failure", recordError);
    }
  };

  const sendBatch = async (batch: StoredBatch, { keepalive }: SendOptions) => {
    try {
      const events = await storage.getBatchEvents(batch.batchId);
      if (events.length === 0) {
        await storage.dropBatch(batch.batchId);
        return;
      }

      await storage.updateBatchStatus(batch.batchId, "sending");

      const res = await transport.send(
        events.map((event) => event.payload),
        { keepalive }
      );

      const summary = await storage.acknowledgeBatch(batch.batchId, res.result);
      logDropped(summary.dropped);
    } catch (error) {
      await handleSendFailure(batch, error);
    }
  };

  /** Sends the given batches, WORKER_COUNT at a time. */
  const sendBatches = async (batches: StoredBatch[], { keepalive }: SendOptions = {}) => {
    const queue = [...batches];

    const worker = async () => {
      for (let batch = queue.shift(); batch; batch = queue.shift()) {
        await sendBatch(batch, { keepalive });
      }
    };

    await Promise.allSettled(Array.from({ length: WORKER_COUNT }, worker));
  };

  /**
   * Called when a flush ends: if a full batch of events piled up while we were sending, go
   * again right away, otherwise arm the timer for whatever is left.
   */
  const continueAfterFlush = async () => {
    const remaining = await storage.getPendingEvents();

    if (remaining.length >= BATCH_SIZE) {
      await flush();
    } else {
      await scheduleFlush(remaining.length > 0);
    }
  };

  const flush = async ({ keepalive }: SendOptions = {}) => {
    clearFlushTimer();

    if (isFlushing) return;
    isFlushing = true;

    try {
      await pruneIfDue();
      await groupEventsIntoBatches();
      await sendBatches(await storage.getPendingBatches(), { keepalive });
    } finally {
      isFlushing = false;
      await continueAfterFlush();
    }
  };

  const addEvent = async (event: TrackEvent) => {
    const removed = await storage.addEvent(event);
    if (removed > 0) {
      console.warn(`[DOEM] Too many unsent events, dropped the ${removed} oldest`);
    }
    const pendingEvents = await storage.getPendingEvents();
    if (pendingEvents.length >= BATCH_SIZE && !isFlushing) {
      await flush({ keepalive: false });
    } else if (!flushTimer && !isFlushing) {
      flushTimer = setTimeout(flush, FLUSH_INTERVAL_MS);
    }
  };

  return {
    addEvent,
    flush
  };
};

export type Batcher = ReturnType<typeof createBatcher>;
