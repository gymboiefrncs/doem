import type { initialize } from "./client";

declare global {
  var doem: ReturnType<typeof initialize>;
}

export {};
