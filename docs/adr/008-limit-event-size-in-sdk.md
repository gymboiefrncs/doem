---
status: accepted
date: 2026-12-06
---

# Drop oversized events in the SDK

## Context and Problem Statement

Without a size limit, a single event could carry an excessive amount of data for the SDK to send.

How should the SDK handle large events?

## Decision Drivers

- Avoid sending an excessive amount of data.

## Considered Options

- Send events of any size
- Limit the size of each event

## Decision Outcome

Chosen option: "limit the size of each event", to avoid excessive amounts of data being sent. The SDK drops an event that exceeds the limit, logs an error and does not store it.

## Consequences

- Good, because very large payloads are stopped before they are stored or sent.
- Bad, because an oversized event is lost.
- Bad, because the limit is enforced by the SDK only, not for direct API callers.
