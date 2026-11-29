---
status: accepted
date: 2026-11-07
---

# Use Fastify as the backend framework

## Context and Problem Statement

DOEM needs a backend framework to expose HTTP APIs for website registration and event ingestion.

Performance and payload validation are primary considerations, because DOEM is an analytics platform that continuously receives event ingestion requests.

Which framework should DOEM use for its backend?

## Decision Drivers

- High throughput and low overhead for event ingestion requests.
- Built-in request validation and structured API architecture.
- Mature Node.js ecosystem and plugin support.

## Considered Options

- Express
- Fastify
- Hono

## Decision Outcome

Chosen option: "Fastify", because it combines high HTTP performance with built-in JSON schema validation and a mature Node.js plugin ecosystem suited for an event-ingestion API. Between Fastify and Hono, Fastify was also favored based on initial preference and its stronger Node.js-first tooling rather than an exhaustive benchmark comparison.

### Consequences

- Good, because it provides high-throughput HTTP handling and fast JSON serialization for event ingestion.
- Good, because built-in JSON schema validation helps protect the ingestion pipeline from malformed payloads.
- Good, because its mature Node.js plugin ecosystem covers common API needs (such as rate limiting, CORS, and database integration).
- Bad, because its encapsulation model and lifecycle hooks introduce a steeper learning curve than Express or Hono.
- Bad, because published benchmark results may not reflect real-world performance once database writes are included.

## Pros and Cons of the Options

### Express

A widely adopted Node.js web framework.

- Good, because it is widely adopted with a massive ecosystem.
- Good, because it has a simple, familiar middleware model.
- Bad, because it has higher request overhead and lower throughput than Fastify in benchmarks.
- Bad, because it lacks built-in request schema validation and fast JSON serialization.

### Fastify

A performance-oriented Node.js web framework with a plugin-based architecture.

- Good, because it offers high throughput and fast JSON serialization suited for event ingestion.
- Good, because it includes built-in JSON schema validation out of the box.
- Good, because it has a mature, officially maintained ecosystem of Node.js plugins.
- Bad, because its plugin encapsulation system and request lifecycle have a steeper learning curve.

### Hono

A lightweight web framework built on Web Standards supporting multiple JavaScript runtimes.

- Good, because it is lightweight, fast, and supports multiple JavaScript runtimes (Node.js, Bun, Deno, Cloudflare Workers).
- Good, because it has a simple, low-friction API with strong TypeScript inference.
- Bad, because it was designed primarily for edge runtimes and requires an adapter (`@hono/node-server`) to run on Node.js.
- Bad, because its Node.js-specific plugin and middleware ecosystem is smaller and younger than Fastify's.
