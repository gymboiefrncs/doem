---
status: accepted
date: 2026-12-29
---

# Update the catalog in a separate transaction

## Context and Problem Statement

The catalog was updated in the same transaction as visitors, sessions and events. A failure while updating the catalog rolled back the events too, although the catalog is derived data.

Should catalog updates be part of event ingestion's transaction?

## Decision Drivers

- A catalog failure must not lose events.
- A duplicate event must not add to the catalog.

## Considered Options

- One transaction for ingestion and catalog
- One transaction, catching catalog errors
- A second transaction after the events are committed

## Decision Outcome

Chosen option: "a second transaction", because events are safe once the first one commits. Catching the error inside a single transaction does not work: PostgreSQL aborts the transaction, so the events are not saved even though the request appears to succeed. A catalog failure is logged and the request still succeeds. Only events that were actually inserted are cataloged.

## Consequences

- Good, because a catalog failure no longer loses events.
- Good, because the website lock is held only during the catalog step.
- Bad, because stored events and the catalog can be briefly or, after a failure, longer out of step.
- Bad, because resending a failed event does not repair the catalog, since it is now a duplicate. A later event with the same properties does.
- Bad, because the request still waits for the second transaction.
