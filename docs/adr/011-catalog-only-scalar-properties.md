---
status: accepted
date: 2026-12-29
---

# Catalog only scalar properties

## Context and Problem Statement

Event properties can contain scalars, nested objects and arrays. Dashboard queries currently group only by string, number and boolean values, so cataloged objects and arrays could not be used, yet each one took a slot in the limited catalog.

Which properties should the catalog record?

## Decision Drivers

- The catalog should list only what can be queried.
- Catalog slots are limited.
- The stored event must stay as it was sent.

## Considered Options

- Record every path, including objects and arrays
- Record scalar values only, including those nested in objects

## Decision Outcome

Chosen option: "scalar values only", because queries do not currently support objectsor arrays

## Consequences

- Good, because every catalog entry can be used as a dimension.
- Good, because objects and arrays no longer use catalog slots.
- Good, because events are stored unchanged.
- Bad, because the catalog no longer describes the full shape of an event.
- Bad, because arrays cannot be used as dimensions.
