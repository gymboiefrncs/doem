---
status: accepted
date: 2026-11-07
---

# Use PostgreSQL as the primary database

## Context and Problem Statement

DOEM needs a database to store website registrations, visitors, sessions, and events.

These entities have clear relationships: visitors belong to websites, sessions belong to visitors, and events belong to sessions.

The system needs reliable data integrity, transactional operations, and the ability to run analytical queries as the project evolves.

Which database should DOEM use as its primary data store?

## Decision Drivers

- The data is relational and hierarchical.
- Integrity should be enforced at the database level.
- Operations involving multiple related records need to be reliable.
- Analytical queries are expected as the project grows.
- Existing familiarity with PostgreSQL lowers the initial learning curve.

## Considered Options

- PostgreSQL
- MongoDB

## Decision Outcome

Chosen option: "PostgreSQL", because the application's data fits a relational model and the database can enforce relationships, integrity, and transactional consistency.

### Consequences

- Good, because foreign keys and constraints enforce relationships and integrity at the database level.
- Good, because ACID transactions support reliable operations across multiple related records.
- Good, because SQL provides querying and aggregation for future analytics.
- Good, because PostgreSQL's JSON support allows flexible event properties without giving up the relational model.
- Bad, because relational modeling requires deliberate decisions about relationships and constraints.
- Bad, because some analytical workloads may eventually need query optimization or additional infrastructure.

## Pros and Cons of the Options

### PostgreSQL

- Good, because the data naturally fits a relational model.
- Good, because integrity is enforced by the database.
- Good, because ACID transactions are supported.
- Good, because SQL supports future analytics.
- Good, because the author is already familiar with it.
- Bad, because schema changes require database migrations.
- Bad, because schema changes require migrations.

### MongoDB

- Good, because it is a document database with flexible schemas and aggregation pipelines.
- Good, because it could support DOEM's data requirements.
- Bad, because enforcing cross-collection relationships and referential integrity requires extra application-level logic.
