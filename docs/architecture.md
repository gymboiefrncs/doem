# Architecture

## Overview

DOEM is a website analytics system. You install a small JavaScript tracker on yourr site. The tracker records page views and custom events in the visitor's browser, batches them, and sends them to a backend that stores them in PostgreSQL.

**Non-goals**

- Identifying individual people or tracking them across devices or browsers.
- Account-based authentication, email recovery, or multi-user management.

### What exists today

| Area                                                                                                  | Status on this branch                                                                     |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Website registration (`POST /api/v1/websites`)                                                        | Implemented                                                                               |
| Event ingestion (`POST /api/v1/events`, batched, per-event acks)                                      | Implemented                                                                               |
| Browser SDK: identity, sessions, IndexedDB buffer, batching, delivery with retry, backoff, and expiry | Implemented                                                                               |
| Analytics read endpoints and dashboard                                                                | **Not implemented**                                                                       |
| Dashboard authentication and credential recovery                                                      | **Not implemented** (credentials are generated and stored, but nothing verifies them yet) |
| Rate limiting and ingestion abuse protection                                                          | **Not implemented**                                                                       |

### System diagram

```mermaid
flowchart LR
    subgraph Browser["Customer website (browser)"]
        T["Tracker<br/>track / trackPageView"]
        B[Batcher]
        IDB[("IndexedDB<br/>events + batches")]
        LS[("localStorage<br/>visitor + session IDs")]
        TR[Transport]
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

| Path              | Responsibility                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/backend`    | Fastify HTTP API, PostgreSQL access, migrations, tests.                                                                                |
| `packages/sdk`    | Browser tracker, bundled to a single IIFE (`dist/tracker.js`) with esbuild.                                                            |
| `packages/shared` | Zod schemas and inferred types for API request and response contracts.                                                                 |
| `docs/`           | `architecture.md` (this file), `database.md` (full schema reference), `limitations.md` (known limitations), `adr/` (decision records). |

### Backend (`apps/backend`)

Each feature is a module with the same layering: routes → controller → service → repository.

| Concern                                                                                          | Location                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------- |
| App assembly: CORS, env, Postgres plugin, global error handler                                   | `src/app.ts`, `src/server.ts`   |
| Env validation (`DATABASE_URL`, `TOKEN_SECRET`, `PORT`)                                          | `src/config/env.ts`             |
| Website registration                                                                             | `src/modules/website/`          |
| Event ingestion (service orchestrates, helpers filter and build responses, repository holds SQL) | `src/modules/event/`            |
| Transaction helper                                                                               | `src/utils/with-transaction.ts` |
| Secret generation and HMAC hashing                                                               | `src/utils/crypto.ts`           |
| Domain errors rendered as RFC 7807-style JSON                                                    | `src/errors/domain.errors.ts`   |
| Migrations (`node-pg-migrate`)                                                                   | `migrations/`                   |
| Tests: unit, integration against a real database, API                                            | `test/`                         |

### SDK (`packages/sdk/src`)

| Concern                                                                                                         | File                              |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Entry point: reads `data-website-id`, sets `window.doem` / `window.doemReady`                                   | `index.ts`                        |
| Initialization: wires DB, visitor, transport, storage, batcher, tracker; recovers batches; flushes on page exit | `client.ts`                       |
| Builds event payloads; drops oversized or unserializable events                                                 | `tracker.ts`                      |
| Visitor ID (localStorage)                                                                                       | `visitor.ts`                      |
| Session ID and 30-minute inactivity rotation (localStorage)                                                     | `session.ts`                      |
| IndexedDB schema                                                                                                | `idb.ts`                          |
| IndexedDB operations (add event, create batch, acknowledge batch, record failure, prune, …)                     | `storage.ts`                      |
| Flush logic: thresholds, timers, worker pool, expiry pruning                                                    | `batcher.ts`                      |
| HTTP delivery (`fetch` with `keepalive`); classifies errors                                                     | `transport.ts`                    |
| Retry policy: attempt caps, backoff delay, event TTL                                                            | `retry.ts`                        |
| Stored record types                                                                                             | `types.ts`                        |
| Tests (jsdom + `fake-indexeddb`)                                                                                | `test/unit/`, `test/integration/` |

### Shared (`packages/shared/src`)

`schemas/event.ts` (event and batch contracts) and `schemas/website.ts` (registration contracts).

## Core flows

### Website registration

1. The owner submits `name`, `domain`, and `timezone` (validated as an IANA timezone).
2. The service generates a dashboard token and a recovery key (32 random bytes each, hex-encoded) and hashes both with HMAC-SHA-256 keyed by `TOKEN_SECRET`.
3. The repository inserts the website. The Website ID is a UUIDv7 generated by the database default.
4. The response returns the plaintext token and key. This is the only time they are visible.
5. A duplicate domain violates `domain_unique_constraint` and is returned as `409 Conflict`.

### SDK initialization

1. `index.ts` reads `data-website-id` from its own script element and calls `initialize`. A missing ID rejects `window.doemReady`.
2. `initialize` (`client.ts`) opens IndexedDB (`doem_sdk`), then gets or creates the Visitor ID (`doem:visitor:<websiteId>` in localStorage).
3. It creates the transport, storage, and batcher, and passes the batcher and Visitor ID to `createTracker`.
4. The Session ID is resolved lazily, on every event (see [Sessions](#sessions)).
5. It registers a flush for when the page is hidden or closed (see [Page exit](#page-exit)).
6. In the background, it resets any batch left in `sending` back to `pending` and flushes (see [Recovery on startup](#recovery-on-startup)).
7. `window.doem` exposes `track`, `trackPageView`, and `destroy` (which removes the page-exit listeners); `window.doemReady` resolves once initialization completes. Callers should await `window.doemReady`.

```html
<script
  src="https://cdn.yourdomain.com/tracker.js"
  data-website-id="CUSTOMER_WEBSITE_ID"
  defer
></script>
```

Nothing calls `trackPageView` automatically. The host page must call it.

### Event tracking and ingestion

1. The site calls `track(eventName, properties)`.
2. The tracker builds the payload: new Event ID, Website ID, Visitor ID, current Session ID, name, properties, `location.href`, `document.title`, `document.referrer`, and `Date.now()`.
3. If the serialized event is larger than 5 KB, or cannot be serialized (for example, `properties` with a circular reference), it is dropped: `track` logs an error and the event is never stored. `track` still returns the event (see [Event size limit](#event-size-limit)).
4. The batcher persists the event to IndexedDB with `batchId = null` (_pending_), then evaluates whether to flush.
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

## SDK delivery pipeline

### Storage

IndexedDB database `doem_sdk` (version 1) has two object stores:

- **`events`**, key `[websiteId, eventId]`. Value: `{ websiteId, eventId, batchId, payload, createdAt, attemptCount, nextAttemptAt }`. `batchId === null` means the event is not in a batch. It is _pending_ only when `nextAttemptAt` is empty or already past. Otherwise it is waiting for its retry time. `attemptCount` counts retryable rejections of this event. Events stored before retries existed lack the last two fields and are treated as due now.
- **`batches`**, key `batchId`. Value: `{ batchId, websiteId, eventIds, status, attemptCount, createdAt, nextAttemptAt }`. `status` is `pending` (waiting to be sent), `sending` (a request is in flight), or `retry` (the last request failed, and the batch waits until `nextAttemptAt`). `attemptCount` counts failed requests for this batch.

Persisting before sending decouples capture from the outcome of any single request and lets events survive page navigation. Visitor and session IDs stay in localStorage because the tracker reads them synchronously when building each event.

### Flush rules

The batch size (10), flush timer (5000 ms), worker count (3), and prune interval (1 hour) are constants in `batcher.ts`. The retry constants are in `retry.ts`. The batch size of 10 is also the schema maximum in `packages/shared`. Read the values from the code rather than from this document.

A flush runs when any of these happens:

- `addEvent` finds that pending events have reached the batch size.
- The flush timer fires. `addEvent` arms a one-shot timer when none is running.
- The timer armed at the end of a previous flush fires, so retries run on schedule without another `track` call (see [Retry timer](#retry-timer)).
- The SDK starts (see [Recovery on startup](#recovery-on-startup)), or the page is hidden or closed (see [Page exit](#page-exit)).

`flush` is guarded by `isFlushing`, so flushes never overlap within one batcher. A flush:

1. Prunes expired records, at most once per hour (see [Expiry](#expiry)).
2. Drains all _pending_ events into persisted batches of at most 10. Events still waiting for a retry time are skipped.
3. Loads the batches that are `pending` or `retry` and **due** (`nextAttemptAt` empty or in the past).
4. Lets 3 workers pull from a shared queue. Each worker: load the batch's events → mark `sending` → `transport.send` → apply the result (see below).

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

After the 5th failure of the same batch (`MAX_REJECTION_ATTEMPTS_BATCH`), the batch is dissolved instead. Its events return to _pending_ (`batchId = null`) with a fresh backoff, and a later flush regroups them into a new batch. Their own `attemptCount` is not changed, because a failed request says nothing about an individual event. A long outage therefore does not delete events. They are retried until the [TTL](#expiry) removes them.

### Backoff

`getRetryDelay(attempt)` returns `5 s × 2^(attempt − 1)`, capped at 60 s, with ±20% random jitter so clients do not retry in lockstep. The delays are about 5 s, 10 s, 20 s, 40 s, then 60 s. Jitter is applied after the cap, so the longest wait can reach 72 s. Events and batches use the same function.

### Recovery on startup

A batch marked `sending` when the page closed would otherwise never be sent again. On every start, `resetSendingBatch` sets all `sending` batches back to `pending`, and a flush runs right after, so recovered batches go out without waiting for the next `track` call.

The reset does not check how long a batch has been `sending`. If another tab is sending that batch right now, it can go out twice. This is safe because ingestion is idempotent (see [Known gaps](#known-gaps)).

### Expiry

Unsent data does not stay forever. `pruneExpired` deletes every event whose `createdAt` is older than `EVENT_TTL_MS` (24 hours), whatever its state. It then deletes batches that have no event left and were themselves created before the cutoff.

It runs at the start of a flush, at most once per hour per page load, so the first flush after the SDK starts always prunes. An event can therefore outlive the TTL by up to an hour, and a page that never flushes never prunes. A warning logs how many events were deleted. This bounds how long an outage can keep data in IndexedDB. It does not cap the number of stored events.

### Page exit

`initialize` registers a flush for when the document becomes hidden (`visibilitychange`) and for `pagehide`. `destroy` removes both listeners. The transport sends with `keepalive: true` so the request can finish after the page unloads.

This is best effort: the flush reads IndexedDB before it sends, and the browser may stop the page first. Anything not sent stays in IndexedDB and goes out on the visitor's next visit, unless it expires first. A flush on exit does not bypass backoff, because records that are not yet due are skipped.

### Event size limit

The tracker drops any event larger than 5 KB (`MAX_EVENT_SIZE` in `tracker.ts`, measured on the JSON-serialized event), and any event that cannot be serialized. A full batch of 10 is then at most about 50 KB, under the 64 KB limit that browsers apply to `keepalive` request bodies. A larger body can be rejected by the browser before it is sent, and the batch would then be retried until it expired.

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
- Resolved on every `track` call. A new Session ID is generated if none exists or more than 30 minutes have passed since `lastActivity`. Each call refreshes `lastActivity`.
- The backend does not decide when sessions start or end. It stores what the SDK sends and enforces only that a session belongs to one visitor.

## Invariants

- **Events are persisted locally before any network call.** Nothing is sent that is not already in IndexedDB.
- **Delivery is at-least-once, bounded by the TTL.** A failed request alone never deletes an event. An event is deleted when the backend accepts it, rejects it as not retryable, or rejects it as retryable 3 times. It is also deleted when its batch gets a permanent `4xx`, or when it is older than 24 hours.
- **Identity is always `(website_id, id)`.** Never look up a visitor, session, or event by ID alone.
- **Ingestion is idempotent on `(website_id, event_id)`.** Resending a batch never creates duplicates, and already-stored events are reported as accepted. This is what makes "delete on accepted, retry on failure" safe.
- **A session belongs to exactly one visitor.** Enforced twice: within the batch and against the database (the conditional upsert).
- **A batch is atomic.** It either commits fully (with per-event rejections recorded in the response only) or rolls back.
- **Lock order is stable.** Visitor and session upserts are sorted by key.
- **Contracts come from `packages/shared`.** The SDK's batch size must not exceed the schema's `max(10)`.
- **Credentials are never stored in plaintext.** They are stored as HMAC-SHA-256 keyed by `TOKEN_SECRET`. Changing `TOKEN_SECRET` invalidates every stored hash.

## Security

- The **Website ID is public** and identifies a property. It is not a secret.
- The **dashboard token** and **recovery key** are independent secrets, stored only as hashes.
- Visitor and session IDs are pseudonymous, not verified identities.
- Ingestion checks that the website exists and that sessions belong to the claimed visitor.

## Known gaps

Product-level limitations of the anonymous design (visitor identity, cross-device tracking, credential recovery) are listed in [limitations.md](./limitations.md).

- **No cross-tab coordination.** Each tab runs its own batcher over the same IndexedDB. Two tabs can send the same events, and starting a tab resets batches in `sending` without checking their age, so it can resend a batch another tab is sending. This is safe because ingestion is idempotent, but wasteful.
- **No cap on the number of stored events.** Only the 24-hour TTL bounds what stays in IndexedDB.
