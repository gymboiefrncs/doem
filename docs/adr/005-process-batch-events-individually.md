---
status: accepted
date: 2026-11-25
---

# Accept or reject each event in a batch individually

## Context and Problem Statement

A batch can contain valid and invalid events. Rejecting the whole batch because of one of them would lose the valid ones.

How should the backend handle invalid events in a batch?

## Decision Drivers

- Valid events must be processed even when others in the batch are invalid.
- The SDK needs to know what happened to each event.

## Considered Options

- Reject the whole batch
- Drop only the invalid events

## Decision Outcome

Chosen option: "drop only the invalid events", and report a result for each event. This first applied to website and session ownership checks. From 2026-11-30 it also covers validation of each event's contents. A request whose batch structure is invalid is still rejected as a whole.

## Consequences

- Good, because one invalid event does not block the others.
- Good, because the SDK can stop retrying events that will never be accepted.
- Bad, because the response and the SDK's handling of it are more complex.
- Bad, because rejected events are lost.
