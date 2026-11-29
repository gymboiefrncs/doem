# Architecture

## Overview

DOEM is a website analytics system. Website owners install a small JavaScript tracker on their site. The tracker records page views and custom events in the visitor's browser, batches them, and sends them to a backend that stores them in PostgreSQL.

**Non-goals**

- Identifying individual people or tracking them across devices or browsers.
- Account-based authentication, email recovery, or multi-user management.

### What exists today

| Area                                                                  | Status on this branch                                                                     |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Website registration (`POST /api/v1/websites`)                        | Implemented                                                                               |
| Event ingestion (`POST /api/v1/events`, batched, per-event acks)      | Implemented                                                                               |
| Browser SDK: identity, sessions, IndexedDB buffer, batching, delivery | Implemented                                                                               |
| Analytics read endpoints and dashboard                                | **Not implemented**                                                                       |
| Dashboard authentication and credential recovery                      | **Not implemented** (credentials are generated and stored, but nothing verifies them yet) |
| Rate limiting and ingestion abuse protection                          | **Not implemented**                                                                       |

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

| Path              | Responsibility                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `apps/backend`    | Fastify HTTP API, PostgreSQL access, migrations, tests.                                                                    |
| `packages/sdk`    | Browser tracker, bundled to a single IIFE (`dist/tracker.js`) with esbuild.                                                |
| `packages/shared` | Zod schemas and inferred types for API request and response contracts.                                                     |
| `docs/`           | `architecture.md` (this file's predecessor), `database.md` (full schema reference), `development-notes.md` (progress log). |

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

| Concern                                                                        | File                              |
| ------------------------------------------------------------------------------ | --------------------------------- |
| Entry point: reads `data-website-id`, sets `window.doem` / `window.doemReady`  | `index.ts`, `client.ts`           |
| Wires together DB, visitor, transport, storage, batcher; builds event payloads | `tracker.ts`                      |
| Visitor ID (localStorage)                                                      | `visitor.ts`                      |
| Session ID and 30-minute inactivity rotation (localStorage)                    | `session.ts`                      |
| IndexedDB schema                                                               | `idb.ts`                          |
| IndexedDB operations (add event, create batch, acknowledge batch, …)           | `storage.ts`                      |
| Flush logic: thresholds, timer, worker pool                                    | `batcher.ts`                      |
| HTTP delivery (`fetch`)                                                        | `transport.ts`                    |
| Stored record types                                                            | `types.ts`                        |
| Tests (jsdom + `fake-indexeddb`)                                               | `test/unit/`, `test/integration/` |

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
2. `createTracker` opens IndexedDB (`doem_sdk`), then gets or creates the Visitor ID (`doem:visitor:<websiteId>` in localStorage).
3. It creates the transport, storage, and batcher.
4. The Session ID is resolved lazily, on every event (see [Sessions](#sessions)).
5. `window.doem` exposes `track` and `trackPageView`; `window.doemReady` resolves once initialization completes. Callers should await `window.doemReady`.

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
3. The batcher persists the event to IndexedDB with `batchId = null` (_pending_), then evaluates whether to flush.
4. A flush groups pending events into batches of at most 10, persists each batch, and sends them through a pool of 3 workers. See [SDK delivery pipeline](#sdk-delivery-pipeline).
5. The transport posts `{ events: [...] }` to `/api/v1/events`.
6. The backend validates the body against `trackEventBatchSchema`, runs [ingestion](#backend-ingestion-algorithm), and replies `202` with one result per event, in input order.
7. The SDK applies the results to IndexedDB.

### Backend ingestion algorithm

Each request runs in **one database transaction** (`event.service.ts`):

1. **Website check.** One query finds which of the batch's Website IDs exist. Events for unknown websites are rejected with `"Website not found."`.
2. **In-batch session ownership.** The first event in the batch to claim a session fixes its visitor. Later events using that session with a different visitor are rejected with `"Session does not belong to the specified visitor."`.
3. **Visitor upsert.** Visitors are inserted, or `last_seen_at` is bumped.
4. **Session upsert with ownership check.** Sessions are inserted, or `last_activity_at` is bumped, **only if the stored `visitor_id` matches**. Only sessions that were inserted or matched are returned. Events whose session is missing from the result are rejected with the same session-ownership reason.
5. **Event insert.** Accepted events are inserted with `ON CONFLICT (website_id, event_id) DO NOTHING`.
6. **Response.** `buildResponse` returns `received`, `accepted`, `rejected`, and a `result` entry per event.

Notes:

- A duplicate event (already stored) is **not** a rejection. It is reported as `accepted`, so the SDK can safely delete it after a lost acknowledgement.
- Visitor and session upserts are sorted by key so concurrent batches take row locks in a consistent order and avoid deadlocks.
- Any unexpected error rolls back the whole batch and returns `500`. Schema validation failures return `400` for the **whole** batch.
- All inserts use `UNNEST` arrays, so a batch costs a fixed number of queries.

### Dashboard read path

Not implemented on this branch. There are no `GET` endpoints, and nothing verifies the dashboard token or recovery key. Registration only stores their hashes. When this is built, document the endpoints, how the token is presented, and the recovery and rotation flow here.

## SDK delivery pipeline

### Storage

IndexedDB database `doem_sdk` (version 1) has two object stores:

- **`events`**, key `[websiteId, eventId]`. Value: `{ websiteId, eventId, batchId, payload, createdAt }`. `batchId === null` means _pending_.
- **`batches`**, key `batchId`. Value: `{ batchId, websiteId, eventIds, status, attemptCount, createdAt, nextAttemptAt }`.

`StoredBatch.status` is typed `"pending" | "sending" | "retry"`. Today only `pending` and `sending` are used. `retry`, `attemptCount`, and `nextAttemptAt` are reserved for the unbuilt retry policy.

Persisting before sending decouples capture from the outcome of any single request and lets events survive page navigation. Visitor and session IDs stay in localStorage because the tracker reads them synchronously when building each event.

### Flush rules

Constants (batch size 10, timer 5000 ms, 3 workers) are currently inline in `batcher.ts`, and the batch size of 10 is also the schema maximum in `packages/shared`. Read them from the code rather than from this document.

- `addEvent` flushes immediately when pending events reach the batch size, otherwise arms a one-shot timer.
- `flush` is guarded by `isFlushing`, so flushes never overlap within one batcher.
- A flush (1) drains all pending events into persisted batches, (2) loads batches with status `pending`, and (3) lets 3 workers pull from a shared queue.
- Each worker: load the batch's events → mark `sending` → `transport.send` → `acknowledgeBatch`.
- When a flush ends, it re-flushes immediately if 10 or more events are pending, otherwise re-arms the timer if any are pending.

### Acknowledgement handling

`acknowledgeBatch` runs in a single IndexedDB transaction:

| Result for an event | SDK action                                     |
| ------------------- | ---------------------------------------------- |
| `accepted`          | Delete the event.                              |
| `rejected`          | Set `batchId = null`, returning it to pending. |
| (afterwards)        | Delete the batch record.                       |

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

Product-level limitations of the anonymous design (visitor identity, cross-device tracking, credential recovery) are listed in [LIMITATIONS.md](./LIMITATIONS.md).

- **No cross-tab coordination.** Each tab runs its own batcher over the same IndexedDB. Two tabs can send the same events. This is safe because ingestion is idempotent, but wasteful.
