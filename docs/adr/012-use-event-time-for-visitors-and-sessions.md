---
status: accepted
date: 2026-12-29
---

# Date visitors and sessions by event time

## Context and Problem Statement

The SDK can hold events and send them later. Events kept their own timestamp, but visitors and sessions were dated by when the server received them. A delayed delivery could put a page view and its session on different days.

Which time should visitors and sessions use?

## Decision Drivers

- Reports should agree on which day activity happened.
- Batches can arrive late and out of order.

## Considered Options

- Server arrival time
- Event timestamp sent by the client

## Decision Outcome

Chosen option: "event timestamp", because events are already dated this way. A session starts at its earliest event and its last activity is its latest one. Visitor first and last seen times follow the same rule. Each new batch can only widen these ranges.

## Consequences

- Good, because visitor, session and page view reports use the same clock.
- Good, because the order in which batches arrive does not change the result.
- Bad, because the times depend on the visitor's device clock. Accepted timestamps are limited to 48 hours in the past and 5 minutes in the future.
- Bad, because a late event can change figures for an earlier day.
