---
status: accepted
date: 2026-12-29
---

# Catalog only scalar properties

## Context and Problem Statement

Event properties can contain scalars, nested objects and arrays. Dashboard queries can only group by `string`, `number` and `boolean` values. Objects and arrays in the catalog could never be queried, but each one used a slot in the limited catalog.

Which properties should the catalog record?

## Decision Drivers

- The catalog should list only what can be queried.
- Catalog slots are limited.
- The stored event must stay as it was sent.

## Considered Options

- Record every path, including objects and arrays
- Record scalar values only, including those nested in objects

## Decision Outcome

Chosen option: "scalar values only", because nothing can query an object or an array. Nested objects are still traversed, so `{ "user": { "plan": "free" } }` records `["user", "plan"]` but not `["user"]`. Arrays are skipped entirely. Traversal stays within the existing depth, key count and key length limits.

## Consequences

- Good, because every catalog entry can be used as a dimension.
- Good, because objects and arrays no longer use catalog slots.
- Good, because events are stored unchanged.
- Bad, because the catalog no longer describes the full shape of an event.
- Bad, because supporting array queries later will need discovery to change, and existing events will not be cataloged automatically.
