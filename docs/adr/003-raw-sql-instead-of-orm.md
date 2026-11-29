---
status: accepted
date: 2026-11-07
---

# Use direct SQL through pg instead of an ORM

## Context and Problem Statement

DOEM needs a database access layer to interact with PostgreSQL.

The project is also an opportunity to build a deeper understanding of SQL and relational database operations.

How should DOEM's application code access the database?

## Decision Drivers

- Minimal abstraction between the application and PostgreSQL.
- Avoiding unnecessary dependencies and extra processing layers.
- Learning SQL and relational database operations by writing queries directly.

## Considered Options

- `pg` client with direct SQL
- Object-Relational Mapper (ORM)
- Query builder

## Decision Outcome

Chosen option: "`pg` client with direct SQL", because it keeps the application as close to PostgreSQL as possible, avoids extra dependencies and layers, and supports the goal of learning SQL through direct query implementation.

### Consequences

- Good, because there is direct control over SQL queries and database operations.
- Good, because there are fewer abstraction layers between the application and PostgreSQL.
- Good, because it builds familiarity with SQL and relational database concepts.
- Good, because there is no dependency on ORM-specific query APIs or abstractions.
- Bad, because SQL queries must be written and maintained manually.
- Bad, because it may slow down development.
- Bad, because the author is responsible for query correctness, parameterization, and database interaction patterns.
- Bad, because schema changes may require manual updates to queries and application types.

## Pros and Cons of the Options

### `pg` client with direct SQL

- Good, because it adds the least abstraction and overhead.
- Good, because it supports learning SQL directly.
- Bad, because queries, parameterization, and mapping are all handled manually.

### Object-Relational Mapper (ORM)

An ORM provides a higher-level interface for database interactions, which can simplify common CRUD operations and data mapping.

- Good, because it can simplify CRUD operations and data mapping.
- Bad, because heavy abstraction hides the underlying SQL, adds runtime overhead, and can make complex analytical queries awkward to express.

### Query builder

- Good, because it has less overhead and abstraction than an ORM.
- Bad, because it still requires learning a library-specific query API and adds an extra abstraction layer over raw SQL.
