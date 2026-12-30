---
status: accepted
date: 2026-11-29
---

# Use IndexedDB for SDK event and batch storage

## Context and Problem Statement

The DOEM SDK needs persistent browser-side storage for queued events and batches.

The storage mechanism must support retaining events before transmission, organizing them into batches, and updating their states as batches are processed.

Which browser storage mechanism should the SDK use?

## Decision Drivers

- Storing structured records without manual serialization.
- Non-blocking (asynchronous) storage operations.
- Transactional updates across related event and batch records.
- Enough storage capacity for queued events and batches.

## Considered Options

- IndexedDB
- localStorage

## Decision Outcome

Chosen option: "IndexedDB", because it stores structured data, is asynchronous, supports transactions across object stores, and offers more storage capacity than `localStorage`.

### Consequences

- Good, because event and batch records can be stored as structured data through the structured clone algorithm, without manual `JSON.stringify()` and `JSON.parse()`.
- Good, because storage operations are asynchronous and do not block the main thread.
- Good, because related updates across the event and batch stores can be committed or rolled back together through transactions.
- Good, because it generally provides substantially more storage capacity than `localStorage`.
- Bad, because the API is more complex than `localStorage`.
- Bad, because asynchronous operations need extra coordination and error handling.
- Bad, because storage usage is still subject to browser-specific quotas and storage policies.

## Pros and Cons of the Options

### IndexedDB

- Good, because it stores structured JavaScript values.
- Good, because its operations are asynchronous.
- Good, because it supports transactions across object stores.
- Good, because it has greater storage capacity.
- Bad, because the API is more complex and needs more error handling.

### `localStorage`

A simpler key-value storage API.

- Good, because the API is simple.
- Bad, because values are strings, so records need manual serialization.
- Bad, because its operations are synchronous.
- Bad, because it has limited capacity.
- Bad, because it has no transaction support across multiple records.
