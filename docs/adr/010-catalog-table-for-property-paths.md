---
status: accepted
date: 2026-12-21
---

# Store property paths in a catalog table

## Context and Problem Statement

The dashboard needs to know which properties each event has, and their data types, so that it can offer them as dimensions and validate queries. This information is inside the `properties` JSONB column of the `events` table. Reading it from there means traversing the JSON of every matching event, which is expensive and gets slower as events accumulate.

How should the backend make property paths available to the dashboard?

## Decision Drivers

- Avoid repeatedly traversing the `events.properties` JSONB column to discover property paths.
- Make property discovery and query validation fast for dashboard analytics.

## Considered Options

- Traverse the `events.properties` column whenever the paths are needed
- Store the paths in a catalog table, traversing each event once in the application

## Decision Outcome

Chosen option: "a catalog table", because each stored event is traversed only once, at ingestion, and the dashboard reads the result from the `property_paths` table without touching event data.

## Consequences

- Good, because the dashboard can list available properties without traversing event data.
- Good, because the work happens during event ingestion rather than during dashboard requests.
- Good, because a query's dimensions can be validated against the catalog.
- Bad, because event ingestion needs additional database operations to keep the catalog up to date.
- Bad, because the catalog uses additional storage.
- Bad, because updating the catalog can fail after events are stored, leaving properties missing until a later event records them ([014](./014-update-catalog-in-separate-transaction.md)).
- Bad, because catalog growth needs explicit limits ([012](./012-limit-catalog-size-per-website.md)).
