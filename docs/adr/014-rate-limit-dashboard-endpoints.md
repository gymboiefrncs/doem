---
status: accepted
date: 2026-12-29
---

# Rate limit dashboard endpoints by IP address

## Context and Problem Statement

The dashboard read and query endpoints had no rate limit, although each request runs database queries.

How should they be limited?

## Decision Drivers

- Protect the database from repeated requests.
- Allow normal dashboard use.
- Requests with invalid tokens should count too.

## Considered Options

- A separate limit for each route
- One shared limit for all dashboard endpoints
- One shared limit for reads and a separate, lower one for custom queries

## Decision Outcome

Chosen option: "shared reads and separate queries". Per IP address, all dashboard `GET /websites/*` routes share 120 requests a minute, and the query route allows 30. Both limits are applied before authentication.

## Consequences

- Good, because the more expensive query route has a tighter limit.
- Good, because guessing tokens on these routes is limited.
- Bad, because people behind one IP address share the limits.
- Bad, because counts are kept in memory, so they reset on restart and are not shared between server instances.
- Bad, because with `trustProxy: true` a caller can fake their IP address. This must be fixed before deployment.
