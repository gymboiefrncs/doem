import { EVENT_TTL_MS } from "./retry";
import type { createStorage } from "./storage";
import type { TrackEvent } from "./tracker";
import { TransportError, type createTransport } from "./transport";
import type { DroppedEvent } from "./types";

const BATCH_SIZE = 10;
const FLUSH_INTERVAL_MS = 5000;
const WORKER_COUNT = 3;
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

export const createBatcher = (
  storage: ReturnType<typeof createStorage>,
  transport: ReturnType<typeof createTransport>
) => {
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let isFlushing = false;
  let lastPrune = 0;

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

  const flush = async () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }

    if (isFlushing) return;
    isFlushing = true;

    try {
      await pruneIfDue();
      let pendingEvents = await storage.getPendingEvents();

      while (pendingEvents.length > 0) {
        const eventsToBatch = pendingEvents.slice(0, BATCH_SIZE);
        await storage.createBatch(eventsToBatch);
        pendingEvents = await storage.getPendingEvents();
      }

      const pendingBatches = await storage.getPendingBatches();

      const batchQueue = [...pendingBatches];

      const worker = async () => {
        while (batchQueue.length > 0) {
          const batch = batchQueue.shift();

          if (!batch) continue;

          try {
            const events = await storage.getBatchEvents(batch.batchId);
            if (events.length === 0) continue;

            await storage.updateBatchStatus(batch.batchId, "sending");

            const res = await transport.send(events.map((event) => event.payload));

            const summary = await storage.acknowledgeBatch(batch.batchId, res.result);
            logDropped(summary.dropped);
          } catch (error) {
            // the request itself is wrong (400, 404, ...): resending cannot help, so drop it
            if (error instanceof TransportError && error.isPermanent) {
              console.warn(`[DOEM] Dropping batch, the server refused it: ${error.message}`);
              try {
                await storage.dropBatch(batch.batchId);
                continue;
              } catch {
                console.log("Failed to drop batch after a permanent failure");
              }
            }

            console.error("Failed to send batch:", error);
            // request failed, so record it: bumps the attempt count and sets the backoff time
            try {
              await storage.recordBatchFailure(batch.batchId);
            } catch {
              console.log("Failed to update batch status to pending after failed send");
            }
          }
        }
      };
      const workers = Array.from({ length: WORKER_COUNT }, worker);
      await Promise.allSettled(workers);
    } finally {
      isFlushing = false;

      const remaining = await storage.getPendingEvents();
      if (remaining.length >= BATCH_SIZE) {
        await flush();
      } else {
        await scheduleFlush(remaining.length > 0);
      }
    }
  };

  const addEvent = async (event: TrackEvent) => {
    await storage.addEvent(event);
    const pendingEvents = await storage.getPendingEvents();
    if (pendingEvents.length >= BATCH_SIZE && !isFlushing) {
      await flush();
    } else if (!flushTimer && !isFlushing) {
      flushTimer = setTimeout(flush, FLUSH_INTERVAL_MS);
    }
  };

  return {
    addEvent,
    flush
  };
};
