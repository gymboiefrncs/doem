import { describe, expect, it } from "vitest";
import { getRetryDelay, MAX_REJECTION_ATTEMPTS, RETRY_BASE_DELAY_MS } from "../../src/retry";

describe("getRetryDelay", () => {
  it("doubles the delay after every rejection", () => {
    const noJitter = () => 0.5;

    expect(getRetryDelay(1, noJitter)).toBe(RETRY_BASE_DELAY_MS);
    expect(getRetryDelay(2, noJitter)).toBe(RETRY_BASE_DELAY_MS * 2);
    expect(getRetryDelay(3, noJitter)).toBe(RETRY_BASE_DELAY_MS * 4);
  });

  it("stays within +-20% of the exponential delay", () => {
    expect(getRetryDelay(1, () => 0)).toBe(RETRY_BASE_DELAY_MS * 0.8);
    expect(getRetryDelay(1, () => 1)).toBe(RETRY_BASE_DELAY_MS * 1.2);
  });

  it("allows a small, bounded number of attempts", () => {
    expect(MAX_REJECTION_ATTEMPTS).toBe(3);
  });
});
