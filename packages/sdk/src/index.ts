/**
 * Entry point of the script-tag build (dist/tracker.js). Runs as soon as the script loads:
 * reads its own `data-*` attributes, starts the SDK and exposes it on `window`.
 *
 *   <script src="tracker.js" data-website-id="..." data-api-url="..." defer></script>
 *
 * `data-api-url` is optional. Pages can await `window.doemReady` or use `window.doem` directly.
 */
import { initialize } from "./client";

const script = document.currentScript;

if (!(script instanceof HTMLScriptElement)) {
  throw new Error("[DOEM] Unable to identify SDK script element.");
}

const { websiteId, apiUrl } = script.dataset;

window.doemReady = initialize({ websiteId, apiUrl }).then((tracker) => {
  window.doem = tracker;
  return tracker;
});

window.doemReady.catch((error: unknown) => {
  console.error("[DOEM] Failed to initialize SDK:", error);
});
