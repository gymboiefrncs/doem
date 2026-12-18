/**
 * An event the backend rejected as retryable is dropped after this many rejections.
 * Counted per event, from the backend's per-event results.
 */
export const MAX_REJECTION_ATTEMPTS = 3;

/**
 * A batch whose request keeps failing outright (network down, 5xx, ...) is dissolved after this
 * many failed sends, and its events go back to pending to be batched again.
 * Counted per batch, because no per-event answer was ever received.
 */
export const MAX_BATCH_SEND_FAILURES = 5;

/** Delay before the first retry of a rejected event. Doubles after every rejection. */
export const RETRY_BASE_DELAY_MS = 5000;
export const RETRY_MAX_DELAY_MS = 60000;

export const MAX_RETRY_AFTER_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Backoff before an event is sent again after its `attempt`-th rejection (1-based):
 * 5s, 10s, 20s, ... with +-20% jitter so clients do not retry in lockstep.
 */
export const getRetryDelay = (attempt: number, random: () => number = Math.random): number => {
  const exponential = Math.min(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), RETRY_MAX_DELAY_MS);
  const jitter = 1 + (random() - 0.5) * 0.4;
  return Math.round(exponential * jitter);
};

export const delayFor = (attempt: number, retryAfterMs: number | null): number =>
  Math.max(getRetryDelay(attempt), Math.min(retryAfterMs ?? 0, MAX_RETRY_AFTER_MS));
