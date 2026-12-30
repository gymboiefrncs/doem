---
status: accepted
date: 2026-12-29
---

# Limit the catalog per event name and per website

## Context and Problem Statement

The Website ID is public, so anyone can send events with new property keys and new event names. A limit of 200 paths per event name did not bound the catalog, because the number of event names was unlimited.

How should catalog growth be limited?

## Decision Drivers

- A website's catalog must have a fixed upper bound.
- Hitting a limit must not lose events.

## Considered Options

- Limit paths per event name only
- Limit paths per event name, and event names per website
- Limit the total number of paths per website

## Decision Outcome

Chosen option: "paths per event name, and event names per website", with 200 paths and 100 event names. Events over either limit are still stored and counted, but properties that did not fit are not cataloged. An event name takes a slot only when it has at least one cataloged property.

## Consequences

- Good, because a website can have at most 20,000 cataloged paths.
- Good, because no events are lost when a limit is reached.
- Good, because event names already in the catalog can still add paths.
- Bad, because slots are never freed, so junk names or keys can block real ones.
- Bad, because properties over a limit cannot be used as dimensions.
- Bad, because this limits only the catalog, not how many events can be stored.
