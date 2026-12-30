---
status: accepted
date: 2026-11-25
---

# Send events in batches

## Context and Problem Statement

Sending one request per event adds HTTP, database and network overhead to every tracked action.

How should events be delivered to the backend?

## Decision Drivers

- Improve ingestion throughput.
- Reduce HTTP, database and network overhead.

## Considered Options

- One request per event
- Several events in one request

## Decision Outcome

Chosen option: "several events in one request", because one request and one set of database operations can handle many events. The backend accepts batches, and the SDK groups queued events before sending them.

## Consequences

- Good, because fewer HTTP requests are needed.
- Good, because events can be saved with fewer database queries.
- Bad, because the backend must report a result for each event in a batch.
- Bad, because the SDK must track the state of both events and batches.
