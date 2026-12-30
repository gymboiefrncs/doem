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

Chosen option: "shared reads and separate queries". Per IP address, the dashboard read routes share one limit, and the custom query route has a separate, lower one. Both limits are applied before authentication.

## Consequences

- Good, because the more expensive query route has a tighter limit.
- Good, because guessing tokens on these routes is limited.
- Bad, because people behind one IP address share the limits.
- Bad, because counts are kept in memory, so they reset on restart and are not shared between server instances.
- Bad, because the limits are only as reliable as the client IP address reported through the proxy.
