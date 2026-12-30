---
status: accepted
date: 2026-12-06
---

# Drop oversized events in the SDK

## Context and Problem Statement

The SDK sends pending batches when the page is closing, using `keepalive` requests. Browsers limit the bodies of these requests to 64 KB. Without a size limit, one large event could make a batch impossible to send.

How should the SDK handle large events?

## Decision Drivers

- Batches must fit within the `keepalive` body limit.
- Users should not be able to send excessively large payloads.

## Considered Options

- Send events of any size
- Drop events larger than 5 KB in the SDK

## Decision Outcome

Chosen option: "drop events larger than 5 KB", so that a full batch stays within the 64 KB limit. The SDK logs an error and does not store the event.

## Consequences

- Good, because a full batch fits in one `keepalive` request.
- Good, because very large payloads are stopped before they are stored or sent.
- Bad, because an oversized event is lost.
- Bad, because the browser limit covers all `keepalive` requests in flight, so several large batches sent together can still be refused and retried.
- Bad, because the limit is enforced by the SDK only, not for direct API callers.
