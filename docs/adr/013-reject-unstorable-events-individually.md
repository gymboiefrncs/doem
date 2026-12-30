---
status: accepted
date: 2026-12-29
---

# Reject events that cannot be stored one at a time

## Context and Problem Statement

Events in a batch are inserted together. A null character, an unpaired surrogate or extremely deep nesting passed validation but failed while being saved, so one event caused the whole batch to be lost and retried.

How should the backend handle such events?

## Decision Drivers

- One bad event must not fail the batch.
- Properties should not be allowed to nest without limit.

## Considered Options

- Let the batch fail
- Check each event before saving and reject only the bad one

## Decision Outcome

Chosen option: "check each event", rejecting it with `INVALID_EVENT`. `properties` can be nested at most 8 levels deep, counting `properties` itself as level 1. The check uses its own stack, so deep data cannot overflow the call stack. Request size stays limited to 64 KB. The SDK limits events to 5 KB, but the backend does not enforce a per-event size.

## Consequences

- Good, because the other events in the batch are saved.
- Good, because unusable events are no longer retried.
- Bad, because every event is walked once more before saving.
- Bad, because an event nested more than 8 levels is rejected for good.
- Bad, because the depth limit does little to limit storage, and a direct API caller can send an event larger than 5 KB.
