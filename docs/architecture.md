# Architecture

## Overview

DOEM is a website analytics system. You install a small JavaScript tracker on your site. The tracker records page views and custom events in the visitor's browser, batches them, and sends them to a backend that stores them in PostgreSQL.

How to install and call the tracker is covered in [`sdk-usage.md`](./sdk-usage.md). This document explains how it works.

**Non-goals**

- Identifying individual people or tracking them across devices or browsers.
- Account-based authentication, email recovery, or multi-user management.

### What exists today

| Area                                                                                                                                                                         | Status on this branch                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Website registration (`POST /api/v1/websites`)                                                                                                                               | Implemented                                                                             |
| Event ingestion (`POST /api/v1/events`, batched, per-event acks)                                                                                                             | Implemented                                                                             |
| Browser SDK: identity, sessions, IndexedDB buffer, batching, delivery with retry, backoff, expiry and a storage cap, automatic page views, global `doem` with loader snippet | Implemented                                                                             |
| Dashboard read endpoints ([details](#dashboard-reads))                                                                                                                       | Partial, with [known bugs](#dashboard-read-bugs)                                        |
| Dashboard UI                                                                                                                                                                 | **Not implemented**                                                                     |
| Dashboard sign-in and sign-out with the dashboard token                                                                                                                      | Implemented                                                                             |
| Credential recovery                                                                                                                                                          | **Not implemented** (the recovery key is generated and stored, but nothing verifies it) |
| Rate limiting (registration, ingestion, sign-in; in memory, per instance)                                                                                                    | Implemented                                                                             |

### System diagram

```mermaid
flowchart LR
    subgraph Browser["Customer website (browser)"]
        S["Loader snippet<br/>queues early doem.track calls"]
        PV["Page views<br/>load, pushState, popstate"]
        T["Tracker<br/>track / pageView"]
        B[Batcher]
        IDB[("IndexedDB<br/>events + batches")]
        LS[("localStorage<br/>visitor + session IDs")]
        TR[Transport]
        S -- "replayed when the SDK loads" --> T
        PV --> T
        T --> LS
        T --> B
        B <--> IDB
        B --> TR
    end
    TR -- "POST /api/v1/events<br/>(up to 10 events)" --> API
    Owner([Website owner]) -- "POST /api/v1/websites" --> API
    subgraph Server["apps/backend (Fastify)"]
        API[Routes → controllers → services → repositories]
    end
    API --> PG[("PostgreSQL")]
    Shared["packages/shared<br/>Zod schemas + types"] -.-> T
    Shared -.-> API
```

## Codebase map

DOEM is a pnpm monorepo: one app and two packages.

| Path              | Responsibility                                                                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/backend`    | Fastify HTTP API, PostgreSQL access, migrations, tests.                                                                                                                                   |
| `packages/sdk`    | Browser tracker, bundled to a single IIFE (`dist/tracker.js`) with esbuild.                                                                                                               |
| `packages/shared` | Zod schemas and inferred types for API request and response contracts.                                                                                                                    |
| `docs/`           | `architecture.md` (this file), `sdk-usage.md` (installing and using the tracker), `database.md` (full schema reference), `limitations.md` (known limitations), `adr/` (decision records). |

### Backend (`apps/backend`)

Each feature is a module with the same layering: routes → controller → service → repository.

| Concern                                                                                          | Location                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------- |
| App assembly: CORS, env, Postgres plugin, global error handler                                   | `src/app.ts`, `src/server.ts`   |
| Env validation (`DATABASE_URL`, `TOKEN_SECRET`, `PORT`)                                          | `src/config/env.ts`             |
| Website registration                                                                             | `src/modules/website/`          |
| Dashboard sign-in and analytics reads                                                            | `src/modules/dashboard/`        |
| Rate limiting                                                                                    | `src/utils/rateLimiter.ts`      |
| Event ingestion (service orchestrates, helpers filter and build responses, repository holds SQL) | `src/modules/event/`            |
| Transaction helper                                                                               | `src/utils/with-transaction.ts` |
| Secret generation and HMAC hashing                                                               | `src/utils/crypto.ts`           |
| Domain errors rendered as RFC 7807-style JSON                                                    | `src/errors/domain.errors.ts`   |
| Migrations (`node-pg-migrate`)                                                                   | `migrations/`                   |
| Tests: unit, integration against a real database, API                                            | `test/`                         |

### SDK (`packages/sdk/src`)

| Concern                                                                                                                                | File                              |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Entry point: reads `data-website-id`, starts the SDK, sets the global `doem`, replays calls queued by the loader snippet               | `index.ts`                        |
| Loader snippet to paste into a page before the script tag                                                                              | `snippet.txt` (in `packages/sdk`) |
| Initialization: returns right away, opens IndexedDB in the background, wires tracker, page views and page-exit flush, recovers batches | `client.ts`                       |
| Builds event payloads (`track`, and `pageView` for the SDK's own use); drops oversized or unserializable events                        | `tracker.ts`                      |
| Automatic page views: first load, `history.pushState`, `popstate`                                                                      | `pageviews.ts`                    |
| Visitor ID (localStorage)                                                                                                              | `visitor.ts`                      |
| Session ID and 30-minute inactivity rotation (localStorage)                                                                            | `session.ts`                      |
| IndexedDB schema                                                                                                                       | `idb.ts`                          |
| IndexedDB operations (add event with storage cap, create batch, acknowledge batch, record failure, prune, …)                           | `storage/`                        |
| Flush logic: thresholds, timers, worker pool, expiry pruning                                                                           | `batcher.ts`                      |
| HTTP delivery (`fetch`, with `keepalive` only on page exit); classifies errors                                                         | `transport.ts`                    |
| Retry policy: attempt caps, backoff delay                                                                                              | `retry.ts`                        |
| Stored record types                                                                                                                    | `types.ts`                        |
| Tests (jsdom + `fake-indexeddb`)                                                                                                       | `test/unit/`, `test/integration/` |

`dev/index.html` is a manual test page.

### Shared (`packages/shared/src`)

`schemas/event.ts` (event and batch contracts), `schemas/website.ts` (registration contracts) and `schemas/dashboard.ts` (sign-in, read query and read response contracts).

## Core flows

### Website registration

1. The owner submits `name`, `domain`, and `timezone` (validated as an IANA timezone).
2. The service generates a dashboard token and a recovery key (32 random bytes each, hex-encoded) and hashes both with HMAC-SHA-256 keyed by `TOKEN_SECRET`.
3. The repository inserts the website. The Website ID is a UUIDv7 generated by the database default.
4. The response returns the plaintext token and key. This is the only time they are visible.
5. A duplicate domain violates `domain_unique_constraint` and is returned as `409 Conflict`.

### SDK initialization

Calling `doem` must work from the moment the script runs, even though IndexedDB takes a moment to open. So `initialize` does not wait for the database. It returns straight away, and any work that needs the database waits inside the SDK.

1. `index.ts` reads `data-website-id` and from its own script element. If it cannot find its script element, it throws.
2. It keeps a reference to the loader snippet's placeholder `doem`, if the page has one (see [Loader snippet](#loader-snippet)).
3. `initialize` (`client.ts`) throws if the Website ID is missing. Otherwise it gets or creates the Visitor ID (`doem:visitor:<websiteId>` in localStorage) and creates the transport.
4. It starts opening IndexedDB (`doem_sdk`) in the background. When the database is open, it creates the storage and the batcher, resets any batch left in `sending` back to `pending`, and flushes (see [Recovery on startup](#recovery-on-startup)). If the database cannot be opened, the SDK logs `[DOEM] Failed to initialize SDK` and does nothing from then on. Events are not stored.
5. Until then, a **proxy batcher** with the same two methods (`addEvent`, `flush`) stands in for the real one. Each call waits for the database and then forwards to the real batcher, in the order the calls were made. This is what lets the tracker and the page-exit listeners be created immediately.
6. It creates the tracker from the proxy batcher and the Visitor ID. The Session ID is resolved lazily, on every event (see [Sessions](#sessions)).
7. It starts [automatic page views](#automatic-page-views) and registers a flush for when the page is hidden or closed (see [Page exit](#page-exit)).
8. `initialize` returns `{ track, destroy }`. `destroy` stops the page views and removes the page-exit listeners.
9. Back in `index.ts`, the result is assigned to `globalThis.doem`, and then the calls the placeholder had queued are replayed on it, in order.

There is nothing to wait for. A call made before the database is open is not lost: it waits inside the proxy.

### Loader snippet

A script loaded with `async` or `defer` can run after the page's own code. The loader snippet is a few lines of inline JavaScript that creates a placeholder `doem` first:

```html
<script>
  globalThis.doem = globalThis.doem || {
    q: [],
    track(...args) {
      this.q.push(args);
    }
  };
</script>
```

- The placeholder's `track` only stores its arguments in `q`.
- When the real SDK starts, `index.ts` takes the placeholder, sets `globalThis.doem` to the real object, and calls `doem.track(...args)` for each stored entry, in order.
- `globalThis.doem || { ... }` keeps an existing `doem`. If the SDK ran first, or the snippet is on the page twice, nothing is overwritten.
- Without the snippet, `stub?.q ?? []` is empty and the replay does nothing. The SDK works the same.

| How the tracker script is loaded | Snippet needed?                                                   |
| -------------------------------- | ----------------------------------------------------------------- |
| Plain `<script>`                 | No, as long as the tag comes before any code that calls `doem`    |
| `defer`                          | Yes, or only call `doem` from event handlers after the page loads |
| `async`                          | Yes                                                               |

### Automatic page views

The SDK records page views itself. Nothing calls a page view method by hand, and `doem` has no such method.

`pageviews.ts` records one `page_view` event in these cases:

- **First load.** Straight away, or after `DOMContentLoaded` if the document is still loading, so the page `<title>` exists.
- **`history.pushState`.** Single-page apps change the URL without reloading the page, and the browser sends no event for it. The SDK replaces `history.pushState` with a wrapper that calls the original and then schedules a page view.
- **`popstate`.** The browser's back and forward buttons.

Details:

- A page view is recorded after `setTimeout(…, 0)`, so a framework that updates the title right after changing the URL has a chance to do it first.
- It compares `pathname + search` with the last recorded page. The same page, or a change in only the `#hash`, is not recorded again.
- `page_view` events have no `properties`. The page is in `url`, `title` and `referrer`.
- **Referrer:** the first page view uses `document.referrer`. Later ones use the full URL of the previous page, because `document.referrer` does not change inside a single-page app.
- `history.replaceState` and hash-based routers are not tracked (see [limitations](./limitations.md)).
- The stop function restores the original `pushState` only if `history.pushState` is still the SDK's wrapper, so it never removes a wrapper installed by someone else afterwards.

### Event tracking and ingestion

1. The site calls `doem.track(eventName, properties)`, or the SDK records a page view itself.
2. The tracker builds the payload: new Event ID, Website ID, Visitor ID, current Session ID, name, properties, `location.href`, `document.title`, a referrer, and `Date.now()`.
3. If the serialized event is larger than 5 KB, or cannot be serialized (for example, `properties` with a circular reference), it is dropped: the tracker logs an error and the event is never stored. `track` still returns the event (see [Event size limit](#event-size-limit)).
4. The batcher persists the event to IndexedDB with `batchId = null` (_pending_). If that takes the number of stored events over the cap, the oldest ones are deleted (see [Storage cap](#storage-cap)). Then the batcher evaluates whether to flush.
5. A flush groups pending events into batches of at most 10, persists each batch, and sends them through a pool of 3 workers. See [SDK delivery pipeline](#sdk-delivery-pipeline).
6. The transport posts `{ events: [...] }` to `/api/v1/events`.
7. The backend validates the request envelope (1 to 10 events, each with a UUID `eventId`), validates each event on its own, runs [ingestion](#backend-ingestion-algorithm), and replies `202` with one result per event, in input order.
8. The SDK applies the results to IndexedDB (see [Acknowledgement handling](#acknowledgement-handling)). If the request itself fails, see [Request failures](#request-failures).

### Backend ingestion algorithm

The route validates only the request envelope: `events` must hold 1 to 10 items, and each item needs a UUID `eventId`, because results are keyed by it (`trackEventEnvelopeSchema`). Everything else is judged per event, so one bad event never fails the batch.

The service then runs this pass (`event.service.ts`). Steps 2 to 6 run in **one database transaction**:

1. **Per-event validation.** Each event is parsed against `trackEventSchema` on its own. An invalid event is rejected with `INVALID_EVENT` and the rest of the batch continues.
2. **Website check.** One query finds which of the batch's Website IDs exist. Events for unknown websites are rejected with `WEBSITE_NOT_FOUND`.
3. **In-batch session ownership.** The first event in the batch to claim a session fixes its visitor. Later events using that session with a different visitor are rejected with `SESSION_VISITOR_MISMATCH`.
4. **Visitor upsert.** Visitors are inserted, or `last_seen_at` is bumped.
5. **Session upsert with ownership check.** Sessions are inserted, or `last_activity_at` is bumped, **only if the stored `visitor_id` matches**. Only sessions that were inserted or matched are returned. Events whose session is missing from the result are rejected with `SESSION_VISITOR_MISMATCH`.
6. **Event insert.** Accepted events are inserted with `ON CONFLICT (website_id, event_id) DO NOTHING`.
7. **Response.** `buildResponse` returns `received`, `accepted`, `rejected`, and a `result` entry per event, in input order. A rejected entry carries `code`, `retryable`, and `reason`.

Notes:

- A duplicate event (already stored) is **not** a rejection. It is reported as `accepted`, so the SDK can safely delete it after a lost acknowledgement.
- Visitor and session upserts are sorted by key so concurrent batches take row locks in a consistent order and avoid deadlocks.
- Any unexpected error rolls back the whole batch and returns `500`. The SDK treats a `5xx` as a transient failure and retries the batch (see [Request failures](#request-failures)).
- An invalid envelope returns `400` for the whole batch. The SDK treats that as permanent and drops the batch.
- All inserts use `UNNEST` arrays, so a batch costs a fixed number of queries.

### Rejection codes

A rejected event carries a code from the registry in `packages/shared/src/rejection.ts`. The registry says whether each rejection is **retryable**, and the backend sends that flag with the result. The SDK never needs to know the codes. It only reads the flag, and treats a missing flag as retryable.

| Code                       | Retryable | Meaning                                           |
| -------------------------- | --------- | ------------------------------------------------- |
| `WEBSITE_NOT_FOUND`        | No        | Website not found.                                |
| `SESSION_VISITOR_MISMATCH` | No        | Session does not belong to the specified visitor. |
| `INVALID_EVENT`            | No        | Event failed validation.                          |

All three are final today. `retryable: true` is for rejections that can clear up later, such as a rate-limit window. To add a rule, add one entry to the registry and one check in the backend.

### Dashboard reads

`POST /api/v1/dashboard/access` takes `{ "dashboardToken": "..." }` and, if it is valid, sets an HTTP-only `dashboard_token` cookie for 7 days. `DELETE` on the same path clears it.

The read endpoints are `GET /api/v1/dashboard/websites/:websiteId/<name>?from=...&to=...`. They are meant to require that cookie, but **currently do not** (see [known bugs](#dashboard-read-bugs)).

`from` and `to` are required ISO 8601 datetimes with `Z` or an offset. `from` is inclusive and `to` is exclusive. A missing or malformed value returns `400`. Encode `+` in an offset as `%2B`.

| `<name>`        | Response                                               | Notes                                                                                               |
| --------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `visitors`      | `[{ date, visitors }]`, by date                        | Distinct visitors with a session started that day.                                                  |
| `sessions`      | `[{ date, sessions }]`, by date                        | Sessions started that day.                                                                          |
| `pageViews`     | `[{ page, viewCount }]`, top 10                        | `page_view` events by URL, without query string or hash. **Currently returns `500`.**               |
| `visitorStatus` | `[{ newVisitorCount, returningVisitorCount }]`         | New means first seen at or after `from`. **Currently returns `500`.**                               |
| `busiestDays`   | `[{ weekday, hour, sessions }]`, by weekday, then hour | Distinct sessions with any event. `weekday` is ISO (1 = Monday). Only slots with data are returned. |

- Dates, weekdays and hours are in the website's timezone. Days without data are left out.
- `visitors` and `sessions` filter on `sessions.started_at`, which is when the backend first stored the session. `pageViews` and `busiestDays` filter on `events.occurred_at`, the client's time. An event delivered late can therefore fall on different days in different reports.

A top referrers query also exists (`findPageCountTopReferrer`), but **no route exposes it**. It returns up to 10 `{ referrer, viewCount }` rows for `page_view` events: the referrer's host without `www.`, or `null` for direct visits, leaving out the website's own domain.

#### Dashboard read bugs

Each one has a test marked `it.fails` in `apps/backend/test/dashboard/`.

| Bug                                                                           | Effect                                                                                         | Likely fix                                                                  |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Read routes are registered on `fastify`, not `protectedRoutes`                | **No authentication.** Anyone who knows a Website ID, which is public, can read its analytics. | Register them on `protectedRoutes`.                                         |
| `:websiteId` is not compared with the signed-in website                       | Once authentication runs, an owner could still read other websites.                            | Compare it with `request.websiteId`.                                        |
| `pageViews` orders by `views`, which does not exist                           | Always `500`.                                                                                  | Order by `page_views`.                                                      |
| `visitorStatus` joins on `e.website_d` and `e.visitor_id`, which do not exist | Always `500`.                                                                                  | Join `events` to `sessions`, then `visitors`, and cast the counts to `int`. |
| `websiteId` is validated only as a string                                     | A value that is not a UUID returns `500`.                                                      | Validate it as a UUID.                                                      |
| `\.` in the referrer query's template string reaches SQL as `.`               | A host such as `www2.example.org` is cut to `.example.org`.                                    | Write `\\.` in the source.                                                  |

## SDK delivery pipeline

### Storage

IndexedDB database `doem_sdk` (version 1) has two object stores:

- **`events`**, key `[websiteId, eventId]`. Value: `{ websiteId, eventId, batchId, payload, createdAt, attemptCount, nextAttemptAt }`. `batchId === null` means the event is not in a batch. It is _pending_ only when `nextAttemptAt` is empty or already past. Otherwise it is waiting for its retry time. `attemptCount` counts retryable rejections of this event. Events stored before retries existed lack the last two fields and are treated as due now.
- **`batches`**, key `batchId`. Value: `{ batchId, websiteId, eventIds, status, attemptCount, createdAt, nextAttemptAt }`. `status` is `pending` (waiting to be sent), `sending` (a request is in flight), or `retry` (the last request failed, and the batch waits until `nextAttemptAt`). `attemptCount` counts failed requests for this batch.

Persisting before sending decouples capture from the outcome of any single request and lets events survive page navigation. Visitor and session IDs stay in localStorage because the tracker reads them synchronously when building each event.

### Storage cap

Unsent events are bounded by their age (see [Expiry](#expiry)) and by their number.

`MAX_STORED_EVENTS` (1000) and `TRIM_TO` (900) are constants in `storage/events.ts`. `addEvent` runs in one IndexedDB transaction:

1. Add the event.
2. Count the stored events. If the count is at most `MAX_STORED_EVENTS`, stop.
3. Otherwise read all events, sort them by `createdAt` (oldest first), and delete the oldest until `TRIM_TO` remain.
4. Resolve with the number of events deleted.

The batcher logs a warning when that number is above 0.

- It trims down to 900, not 1000, so the read-and-sort happens once per 100 events instead of on every event.
- Every event counts, whatever its state, including events inside a batch. Deleting an event from a batch is safe: acknowledgement and failure handling skip events that no longer exist, and a batch that has lost all of its events is dropped by `sendBatch` instead of being kept.
- The cap exists to bound the browser storage and the cost of reading it when sending keeps failing, for example when a site tracks something noisy while the backend is down.

### Flush rules

The batch size (10), flush timer (5000 ms), worker count (3), and prune interval (1 hour) are constants in `batcher.ts`. The retry constants are in `retry.ts`. The batch size of 10 is also the schema maximum in `packages/shared`. Read the values from the code rather than from this document.

A flush runs when any of these happens:

- `addEvent` finds that pending events have reached the batch size.
- The flush timer fires. `addEvent` arms a one-shot timer when none is running.
- The timer armed at the end of a previous flush fires, so retries run on schedule without another `track` call (see [Retry timer](#retry-timer)).
- The SDK starts (see [Recovery on startup](#recovery-on-startup)), or the page is hidden or closed (see [Page exit](#page-exit)).

`flush` takes an optional `{ keepalive }` flag. Only the page-exit flush sets it to `true`. Every other flush sends without it.

`flush` is guarded by `isFlushing`, so flushes never overlap within one batcher. A flush:

1. Prunes expired records, at most once per hour (see [Expiry](#expiry)).
2. Drains all _pending_ events into persisted batches of at most 10. Events still waiting for a retry time are skipped.
3. Loads the batches that are `pending` or `retry` and **due** (`nextAttemptAt` empty or in the past).
4. Lets 3 workers pull from a shared queue. Each worker: load the batch's events → if there are none left, drop the batch → mark `sending` → `transport.send` → apply the result (see below).

When a flush ends, it re-flushes immediately if 10 or more events are pending. Otherwise it arms the timer.

### Retry timer

When a flush ends, `scheduleFlush` arms one timer for whichever comes first:

- the regular 5 s interval, if events are ready now, or
- the earliest `nextAttemptAt` among waiting events and batches.

Nothing polls. The retry time is stored on the record, `getPendingEvents` and `getPendingBatches` skip records that are not due, and `getEarliestRetryAt` turns the stored times into the next timer. Because the schedule lives in IndexedDB, it survives page reloads: the startup flush picks up whatever is due.

### Acknowledgement handling

`acknowledgeBatch` applies the response in a single IndexedDB transaction, one result per event:

| Result for an event                                          | SDK action                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accepted`                                                   | Delete the event.                                                                                                                                                                                                |
| `rejected`, `retryable: false`                               | Delete the event and log a warning (cause `non_retryable`).                                                                                                                                                      |
| `rejected`, retryable (or no flag, as from an older backend) | Count the attempt. On the 3rd rejection (`MAX_REJECTION_ATTEMPTS`), delete the event and log a warning (cause `attempts_exhausted`). Otherwise set `batchId = null` and `nextAttemptAt` to now plus the backoff. |
| (afterwards)                                                 | Delete the batch record.                                                                                                                                                                                         |

### Request failures

When `transport.send` throws, the whole request failed, so none of the events were judged:

| Failure                                                                     | SDK action                                                                                                                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permanent: a `4xx` other than `408` or `429` (`TransportError.isPermanent`) | `dropBatch`: delete the batch and its events, and log a warning. Resending cannot help.                                                                           |
| Anything else: network error, `408`, `429`, `5xx`                           | `recordBatchFailure`: increment the batch's `attemptCount`, set status `retry`, and set `nextAttemptAt` to now plus the backoff. The batch keeps the same events. |

After the 5th failure of the same batch (`MAX_BATCH_SEND_FAILURES`), the batch is dissolved instead. Its events return to _pending_ (`batchId = null`) with a fresh backoff, and a later flush regroups them into a new batch. Their own `attemptCount` is not changed, because a failed request says nothing about an individual event. A long outage therefore does not delete events. They are retried until the [TTL](#expiry) removes them or the [storage cap](#storage-cap) pushes them out.

### Backoff

`getRetryDelay(attempt)` returns `5 s × 2^(attempt − 1)`, capped at 60 s, with ±20% random jitter so clients do not retry in lockstep. The delays are about 5 s, 10 s, 20 s, 40 s, then 60 s. Jitter is applied after the cap, so the longest wait can reach 72 s. Events and batches use the same function.

### Recovery on startup

A batch marked `sending` when the page closed would otherwise never be sent again. Once the database is open, `resetSendingBatch` sets all `sending` batches back to `pending`, and a flush runs right after, so recovered batches go out without waiting for the next `track` call. If the reset fails, it is logged and the flush still runs.

The reset does not check how long a batch has been `sending`. If another tab is sending that batch right now, it can go out twice. This is safe because ingestion is idempotent (see [Known gaps](#known-gaps)).

### Expiry

Unsent data does not stay forever. `pruneExpired` deletes every event whose `createdAt` is older than `EVENT_TTL_MS` (24 hours), whatever its state. It then deletes batches that have no event left and were themselves created before the cutoff.

It runs at the start of a flush, at most once per hour per page load, so the first flush after the SDK starts always prunes. An event can therefore outlive the TTL by up to an hour, and a page that never flushes never prunes. A warning logs how many events were deleted. The [storage cap](#storage-cap) bounds how many events can be stored. The TTL bounds how long they stay.

### Page exit

`initialize` registers a flush for when the document becomes hidden (`visibilitychange`) and for `pagehide`. `destroy` removes both listeners.

This flush is the only one that sends with `keepalive: true`, so the request can finish after the page unloads. A normal flush does not need it, because the page is still there.

This is best effort: the flush reads IndexedDB before it sends, and the browser may stop the page first. Anything not sent stays in IndexedDB and goes out on the visitor's next visit, unless it expires first. A flush on exit does not bypass backoff, because records that are not yet due are skipped. If a flush is already running when the page exits, the exit flush does nothing, and the requests already in flight do not use `keepalive`. A batch left in `sending` is recovered on the next start.

### Event size limit

The tracker drops any event larger than 5 KB (`MAX_EVENT_SIZE` in `tracker.ts`, measured on the JSON-serialized event), and any event that cannot be serialized. A full batch of 10 is then at most about 50 KB, under the 64 KB limit that browsers apply to `keepalive` request bodies. That limit covers all `keepalive` requests in flight together, and the exit flush can send up to 3 batches at once, so batches made of events close to the limit could exceed it. A request the browser refuses counts as a failed request and is retried. Normal events are far smaller than 5 KB.

## Data model

Full column-level reference: [`docs/database.md`](./database.md). Summary:

```mermaid
erDiagram
    websites ||--o{ visitors : "website_id"
    visitors ||--o{ sessions : "(website_id, visitor_id)"
    sessions ||--o{ events : "(website_id, session_id)"
    websites {
        uuid id PK
        varchar domain UK
        text dashboard_token_hash
        text recovery_key_hash
    }
    visitors {
        uuid website_id PK
        uuid visitor_id PK
    }
    sessions {
        uuid website_id PK
        uuid session_id PK
        uuid visitor_id FK
    }
    events {
        uuid website_id PK
        uuid event_id PK
        uuid session_id FK
        jsonb properties
        timestamptz occurred_at
        timestamptz received_at
    }
```

- SDK-generated IDs are only unique **per website**, so every child table carries `website_id` and uses composite primary and foreign keys.
- Foreign keys are composite, so a session cannot point at a visitor of another website, and an event cannot point at a session of another website.
- Deleting a website cascades to its visitors, sessions, and events.
- `occurred_at` is the client timestamp. `received_at` is server time.

### Sessions

- Stored in localStorage as `doem:session:<websiteId>` = `{ sessionId, lastActivity }`.
- Resolved on every event (page views included). A new Session ID is generated if none exists or more than 30 minutes have passed since `lastActivity`. Each call refreshes `lastActivity`.
- The backend does not decide when sessions start or end. It stores what the SDK sends and enforces only that a session belongs to one visitor.

## Invariants

- **Events are persisted locally before any network call.** Nothing is sent that is not already in IndexedDB.
- **Delivery is at-least-once, bounded by the TTL and the cap.** A failed request alone never deletes an event. An event is deleted when the backend accepts it, rejects it as not retryable, or rejects it as retryable 3 times. It is also deleted when its batch gets a permanent `4xx`, when it is older than 24 hours, or when it is among the oldest once more than 1000 events are stored.
- **At most 1000 events are stored.** Adding one that goes over deletes the oldest, down to 900.
- **Identity is always `(website_id, id)`.** Never look up a visitor, session, or event by ID alone.
- **Ingestion is idempotent on `(website_id, event_id)`.** Resending a batch never creates duplicates, and already-stored events are reported as accepted. This is what makes "delete on accepted, retry on failure" safe.
- **A session belongs to exactly one visitor.** Enforced twice: within the batch and against the database (the conditional upsert).
- **A batch is atomic.** It either commits fully (with per-event rejections recorded in the response only) or rolls back.
- **Lock order is stable.** Visitor and session upserts are sorted by key.
- **Contracts come from `packages/shared`.** The SDK's batch size must not exceed the schema's `max(10)`.
- **Credentials are never stored in plaintext.** They are stored as HMAC-SHA-256 keyed by `TOKEN_SECRET`. Changing `TOKEN_SECRET` invalidates every stored hash.
- **`doem` is usable as soon as the SDK script runs.** Calls made before the database is open wait in the proxy batcher and are handled in the order they were made.

## Security

- The **Website ID is public** and identifies a property. It is not a secret.
- The **dashboard token** and **recovery key** are independent secrets, stored only as hashes.
- Visitor and session IDs are pseudonymous, not verified identities.
- Ingestion checks that the website exists and that sessions belong to the claimed visitor.
- **The dashboard read endpoints are not protected yet.** Do not deploy them until the [known bugs](#dashboard-read-bugs) are fixed.

## Known gaps

Product-level limitations of the anonymous design (visitor identity, cross-device tracking, credential recovery) and the SDK's browser limitations are listed in [limitations.md](./limitations.md).

- **No cross-tab coordination.** Each tab runs its own batcher over the same IndexedDB. Two tabs can send the same events, and starting a tab resets batches in `sending` without checking their age, so it can resend a batch another tab is sending. This is safe because ingestion is idempotent, but wasteful.
- **No request timeout.** `fetch` has no deadline. A request that never gets an answer keeps its worker busy, and because a flush only ends when all of its workers are done, no further flush runs until the page is reloaded.
- **Console output is not configurable.** The SDK writes warnings and errors to the browser console, and there is no debug switch to turn them off.
