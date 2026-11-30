/**
 * Registry of reasons the backend can reject a single event.
 *
 * Adding a new ingestion constraint means adding one entry here and one rule
 * in the backend. The SDK never needs to know the codes: it only reads the
 * `retryable` flag that the backend derives from this registry.
 *
 * - `retryable: false` -> the event itself can never be accepted. The SDK drops it.
 * - `retryable: true`  -> the event may be accepted later (for example after a rate
 *   limit window passes). The SDK retries it with backoff, up to an attempt cap.
 */
export const rejectionCodes = {
  WEBSITE_NOT_FOUND: {
    retryable: false,
    reason: "Website not found."
  },
  SESSION_VISITOR_MISMATCH: {
    retryable: false,
    reason: "Session does not belong to the specified visitor."
  },
  INVALID_EVENT: {
    retryable: false,
    reason: "Event failed validation."
  }
} as const satisfies Record<string, { retryable: boolean; reason: string }>;

export type RejectionCode = keyof typeof rejectionCodes;

export const rejectionCodeList = Object.keys(rejectionCodes) as [RejectionCode, ...RejectionCode[]];

export const describeRejection = (code: RejectionCode) => ({
  code,
  retryable: rejectionCodes[code].retryable as boolean,
  reason: rejectionCodes[code].reason as string
});
