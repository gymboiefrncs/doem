import type { initialize } from "./client";

declare global {
  interface Window {
    doem: Awaited<ReturnType<typeof initialize>>;
    doemReady: ReturnType<typeof initialize>;
  }
}

export {};
