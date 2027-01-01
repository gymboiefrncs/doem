# Database Design

## Overview

- **Database:** PostgreSQL, chosen for relational modeling, primary and foreign keys, integrity constraints, indexing, and reliable transactions.
- **Access:** the backend uses the `pg` library with hand-written SQL (no ORM).
- **Migrations:** schema changes are managed with `node-pg-migrate`.

## Entity Hierarchy

```
websites (1) ──< visitors (many) ──< sessions (many) ──< events (many)
```

- A website has many visitors.
- A visitor has many sessions.
- A session has many events.

The SDK generates `visitor_id`, `session_id`, and `event_id`, so they are only unique within a website. Every child table therefore carries `website_id` and identifies its rows (and its parent) by a composite key that starts with it.

## Migration History

1. Create `websites` table.
2. Add unique constraint on `domain`.
3. Rename the constraint to `domain_unique_constraint`.
4. Create `visitors` table.
5. Create `sessions` table.
6. Create `events` table.
7. Remove the surrogate `id` columns from `visitors`, `sessions`, and `events`, and replace them with composite primary keys.
8. Create `property_paths` table.
9. Create `pending_registrations` table.
10. Create `website_recovery_challenges` table.

---

## Table: `websites`

Registered website properties.

| Column                 | Type         | Constraints                                   | Description                                                                                            |
| ---------------------- | ------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `id`                   | UUID         | Primary key, default `uuidv7()`               | The Website ID the SDK uses to identify which property is sending data.                                |
| `name`                 | VARCHAR(100) | Not null                                      | Display name chosen by the owner.                                                                      |
| `domain`               | VARCHAR(255) | Not null, unique (`domain_unique_constraint`) | Domain of the registered website.                                                                      |
| `timezone`             | VARCHAR(100) | Not null, default `UTC`                       | The website's preferred timezone.                                                                      |
| `dashboard_token_hash` | TEXT         | Not null                                      | Hash of the dashboard access token. The original token is returned to the owner once, at registration. |
| `recovery_key_hash`    | TEXT         | Not null                                      | Hash of the recovery key. The original key is returned to the owner once, at registration.             |
| `created_at`           | TIMESTAMPTZ  | Default `current_timestamp`                   | When the website was registered.                                                                       |
| `updated_at`           | TIMESTAMPTZ  | Default `current_timestamp`                   | Last modification of the row. Only credential recovery updates it.                                     |

---

## Table: `pending_registrations`

Registrations waiting for DNS verification. Verifying one moves it to `websites` with the same `id` and deletes every row for that domain. Expired rows are deleted when someone next registers.

| Column                 | Type         | Constraints                     | Description                                                    |
| ---------------------- | ------------ | ------------------------------- | -------------------------------------------------------------- |
| `id`                   | UUID         | Primary key, default `uuidv7()` | Becomes the Website ID.                                        |
| `name`                 | VARCHAR(100) | Not null                        | Display name chosen by the owner.                              |
| `domain`               | VARCHAR(255) | Not null, **not** unique        | Several people can claim a domain until one of them proves it. |
| `timezone`             | VARCHAR(100) | Not null                        | The website's preferred timezone.                              |
| `verification_token`   | TEXT         | Not null                        | Value expected in the DNS TXT record. Not a secret.            |
| `dashboard_token_hash` | TEXT         | Not null, unique                | Hash of the dashboard access token.                            |
| `recovery_key_hash`    | TEXT         | Not null                        | Hash of the recovery key.                                      |
| `created_at`           | TIMESTAMPTZ  | Not null, default now           | When the registration started.                                 |
| `expires_at`           | TIMESTAMPTZ  | Not null                        | 48 hours after `created_at`.                                   |

---

## Table: `website_recovery_challenges`

Open recoveries by DNS. All of a website's rows are deleted when one succeeds. Expired rows are deleted when someone next starts a recovery.

| Column                | Type        | Constraints                                   | Description                                                 |
| --------------------- | ----------- | --------------------------------------------- | ----------------------------------------------------------- |
| `id`                  | UUID        | Primary key, default `uuidv7()`               | Request identifier.                                         |
| `website_id`          | UUID        | Not null, FK → `websites.id` (cascade delete) | Website being recovered. It can have several open requests. |
| `request_secret_hash` | TEXT        | Not null, unique                              | Hash of the secret held by whoever started the request.     |
| `challenge_hash`      | TEXT        | Not null                                      | Hash of the value expected in the DNS TXT record.           |
| `created_at`          | TIMESTAMPTZ | Not null, default now                         | When the recovery started.                                  |
| `expires_at`          | TIMESTAMPTZ | Not null                                      | 48 hours after `created_at`.                                |

---

## Table: `visitors`

Unique anonymous visitors, scoped to a website.

**Primary key:** `(website_id, visitor_id)`

| Column          | Type        | Constraints                                   | Description                                         |
| --------------- | ----------- | --------------------------------------------- | --------------------------------------------------- |
| `website_id`    | UUID        | Not null, FK → `websites.id` (cascade delete) | The website the visitor belongs to.                 |
| `visitor_id`    | UUID        | Not null                                      | Anonymous visitor identifier, generated by the SDK. |
| `first_seen_at` | TIMESTAMPTZ | Not null, default `now()`                     | Time of the visitor's earliest event.               |
| `last_seen_at`  | TIMESTAMPTZ | Not null, default `now()`                     | Time of the visitor's latest event.                 |

---

## Table: `sessions`

Individual browsing sessions. The SDK decides when a session ends: it starts a new session after 30 minutes of inactivity. The database only records `started_at` and `last_activity_at`.

**Primary key:** `(website_id, session_id)`
**Foreign key:** `(website_id, visitor_id)` → `visitors(website_id, visitor_id)` (cascade delete)

| Column             | Type        | Constraints                                   | Description                                             |
| ------------------ | ----------- | --------------------------------------------- | ------------------------------------------------------- |
| `website_id`       | UUID        | Not null, FK → `websites.id` (cascade delete) | The website the session belongs to.                     |
| `session_id`       | UUID        | Not null                                      | Session identifier, generated by the SDK.               |
| `visitor_id`       | UUID        | Not null                                      | The visitor who owns the session, generated by the SDK. |
| `started_at`       | TIMESTAMPTZ | Not null, default `now()`                     | Time of the session's earliest event.                   |
| `last_activity_at` | TIMESTAMPTZ | Not null, default `now()`                     | Time of the session's latest event.                     |

---

## Table: `events`

Tracked website activity, including page views and custom events.

**Primary key:** `(website_id, event_id)`
**Foreign key:** `(website_id, session_id)` → `sessions(website_id, session_id)` (cascade delete)

| Column        | Type         | Constraints               | Description                                                                                                    |
| ------------- | ------------ | ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `website_id`  | UUID         | Not null                  | The website the event belongs to. Part of the session foreign key, so it always matches the session's website. |
| `session_id`  | UUID         | Not null                  | The session in which the event occurred.                                                                       |
| `event_id`    | UUID         | Not null                  | Unique event identifier, generated by the SDK. Used for idempotency.                                           |
| `event_name`  | VARCHAR(255) | Not null                  | Type of event, e.g. `page_view`, `button_click`, `purchase`.                                                   |
| `properties`  | JSONB        | Not null, default `{}`    | Event-specific data. Lets custom events carry different properties without new columns.                        |
| `url`         | TEXT         | Not null                  | URL of the page where the event occurred.                                                                      |
| `title`       | TEXT         |                           | Title of that page.                                                                                            |
| `referrer`    | TEXT         |                           | Referring URL, when available.                                                                                 |
| `occurred_at` | TIMESTAMPTZ  | Not null                  | When the event happened on the website.                                                                        |
| `received_at` | TIMESTAMPTZ  | Not null, default `now()` | When the backend received the event. Kept separate from `occurred_at` to account for delay between the two.    |

---

## Design Decisions

- Every website has its own Website ID, and all child data is tied to it through `website_id`.
- SDK-generated IDs are only unique per website, so identity is always the composite `(website_id, <id>)`.
- Composite foreign keys guarantee that a session's website matches its visitor's, and an event's website matches its session's.
- Deleting a website cascades to its visitors, sessions, and events.
- The event primary key prevents duplicate rows. Combined with `INSERT ... ON CONFLICT DO NOTHING` in the ingestion query, this makes ingestion idempotent.
- Credentials are stored only as hashes.
- Visitors and sessions are stored separately from events, and the backend must create them before inserting an event.
