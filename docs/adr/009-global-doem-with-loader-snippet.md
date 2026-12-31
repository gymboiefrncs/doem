---
status: accepted
date: 2026-12-15
---

# Expose a global `doem` and queue early calls with a loader snippet

## Context and Problem Statement

The SDK used to publish its API in two steps. `window.doemReady` was a promise that resolved once IndexedDB was open, and `window.doem` was set only after that. Every caller had to write `await window.doemReady` before tracking anything.

That made the SDK awkward to use. It also made the load order matter, because the script has to run before any code that uses it, and `async` or `defer` can change when it runs.

How should developers call the SDK?

## Decision Drivers

- Calling `doem.track(...)` should need no setup and no waiting.
- It should work with a plain script tag, `defer`, and `async`, and with frameworks.
- Events made before the SDK is ready must not be lost.
- The SDK must never break the page it runs on.

## Considered Options

- Keep `window.doemReady` and ask callers to await it
- A global `doem` that exists when the script runs, with a plain script tag only
- A global `doem` plus a loader snippet that queues calls made before the script loads

## Decision Outcome

Chosen option: "a global `doem` plus a loader snippet", because it removes the waiting for callers and also works when the script loads late.

- `initialize` is synchronous. It returns `{ track, destroy }` right away and opens IndexedDB in the background. A proxy batcher makes calls wait for the real batcher inside the SDK.
- The SDK sets `globalThis.doem` as soon as it runs.
- A short inline snippet creates a placeholder `doem` that stores calls in a list. When the SDK loads, it takes the placeholder, replaces it with the real object, and replays the stored calls in order.
- The snippet is optional with a plain script tag, and required for `async`.

### Consequences

- Good, because callers write `doem.track("signup")` with no `await`.
- Good, because the script can load with `async`, so a slow download never blocks the page.
- Good, because calls made before the SDK is ready are kept and replayed in order.
- Good, because a plain script tag without the snippet still works.
- Bad, because the snippet is extra code for developers to paste, and it must list every method that can be called early. Today that is only `track`.
- Bad, because the global means a page can run only one tracker.
- Bad, because a developer who saves `doem` in a variable before the SDK loads keeps the placeholder.
