/** An event the backend rejected as retryable is dropped after this many rejections. */
export const MAX_REJECTION_ATTEMPTS = 3;

/** For batch */
export const MAX_REJECTION_ATTEMPTS_BATCH = 5;

export const EVENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Delay before the first retry of a rejected event. Doubles after every rejection. */
export const RETRY_BASE_DELAY_MS = 5000;
export const RETRY_MAX_DELAY_MS = 60000;
/**
 * Backoff before an event is sent again after its `attempt`-th rejection (1-based):
 * 5s, 10s, 20s, ... with +-20% jitter so clients do not retry in lockstep.
 */
export const getRetryDelay = (attempt: number, random: () => number = Math.random): number => {
  const exponential = Math.min(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), RETRY_MAX_DELAY_MS);
  const jitter = 1 + (random() - 0.5) * 0.4;
  return Math.round(exponential * jitter);
};
