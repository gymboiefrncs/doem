---
status: accepted
date: 2026-12-29
---

# Lock the website row while updating the catalog

## Context and Problem Statement

Catalog limits are enforced by reading the existing entries, working out what still fits, and inserting. Concurrent requests could read the same free space and all insert, exceeding the limits.

How should concurrent catalog updates for one website be serialized?

## Decision Drivers

- The limits must hold under concurrent requests.
- Locking must not cause deadlocks with event ingestion.

## Considered Options

- No lock, accepting that the limits can be exceeded
- A per-website advisory lock
- `SELECT ... FOR UPDATE` on the website row
- `SELECT ... FOR NO KEY UPDATE` on the website row

## Decision Outcome

Chosen option: "`FOR NO KEY UPDATE` on the website row", because the row already exists and this lock does not conflict with foreign key checks. `FOR UPDATE` does conflict with them: in a test where two transactions each inserted a visitor and then locked the website, it caused a deadlock. Rows are locked in ID order, before the catalog is read.

## Consequences

- Good, because the catalog limits hold under concurrent requests.
- Good, because inserting visitors and other referencing rows is not blocked.
- Good, because no new table or lock key scheme is needed.
- Bad, because catalog updates for the same website wait for each other.
