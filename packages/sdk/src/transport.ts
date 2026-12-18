import type { TrackEventBatchResponse } from "../../shared/src";
import type { SendOptions } from "./batcher";
import type { TrackEvent } from "./types";

interface TransportConfig {
  apiUrl: string;
}

export class TransportError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(status: number, body: string, retryAfterMs: number | null = null) {
    super(`Failed to send batch: ${status} - ${body}`);
    this.name = "TransportError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }

  /**
   * A client error means the request itself is wrong, so resending cannot help.
   * 408 (timeout) and 429 (rate limited) are the exceptions: they are transient.
   */
  get isPermanent(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429;
  }
}

const parseRetryAfter = (value: string | null): number | null => {
  const seconds = Number(value?.trim());
  return value && Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : null;
};

export const createTransport = (config: TransportConfig) => {
  const endpoint = `${config.apiUrl}/events`;

  const send = async (
    events: TrackEvent[],
    { keepalive }: SendOptions = {}
  ): Promise<TrackEventBatchResponse> => {
    const response = await fetch(endpoint, {
      method: "POST",
      keepalive,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(13000)
    });

    if (!response.ok) {
      const errorBody = await response.text();

      throw new TransportError(
        response.status,
        errorBody,
        parseRetryAfter(response.headers.get("Retry-After"))
      );
    }
    return response.json();
  };

  return { send };
};

export type Transport = ReturnType<typeof createTransport>;
