/**
 * Entry point of the script-tag build (dist/tracker.js). Runs as soon as the script loads:
 * reads its own `data-*` attributes, starts the SDK, exposes it as `doem`, and replays any
 * calls the loader snippet queued before this script arrived.
 *
 *   <script async src="tracker.js" data-website-id="..."></script>
 *
 *  `async` is only safe together with the loader snippet.
 */
import { initialize } from "./client";

const script = document.currentScript;

if (!(script instanceof HTMLScriptElement)) {
  throw new Error("[DOEM] Unable to identify SDK script element.");
}

const { websiteId, apiUrl } = script.dataset;

type QueuedCall = ["track" | "trackPageView", unknown[]];

const stub = globalThis.doem as { q?: QueuedCall[] } | undefined;

const doem = initialize({ websiteId, apiUrl });
globalThis.doem = doem;

for (const [method, args] of stub?.q ?? []) {
  const call = doem[method] as (...args: unknown[]) => void;
  call(...args);
}
