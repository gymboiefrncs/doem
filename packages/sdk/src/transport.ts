import type { TrackEvent } from "./tracker";
import type { TrackEventBatchResponse } from "../../shared/src/index";

interface TransportConfig {
  apiUrl: string;
}

export const createTransport = (config: TransportConfig) => {
  const endpoint = `${config.apiUrl}/events`;

  const send = async (event: TrackEvent[]): Promise<TrackEventBatchResponse> => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ events: event })
    });

    if (!response.ok) {
      const errorBody = await response.text();

      throw new Error(`Failed to send batch: ${response.status} - ${errorBody}`);
    }
    return response.json();
  };
  return { send };
};
