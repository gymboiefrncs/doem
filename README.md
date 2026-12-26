# DOEM

A lightweight website analytics platform built with TypeScript. Add a script tag to your site to record page views and custom events, which are stored in PostgreSQL. Website owners get credentials instead of user accounts.

## Background

DOEM is being built to give website owners a simple way to see how their sites are used, without email-and-password accounts. The goal:

- A browser SDK that collects visitor, session, page view, and custom event data.
- A backend that receives and stores that data per website.
- A private analytics dashboard where owners view their data, signed in with the credentials generated when they register a website.

Dashboard sign-in and some analytics read endpoints exist, but the read endpoints are **not protected yet**. See [what exists today](./docs/architecture.md#what-exists-today).

It is also a learning project focused on backend engineering, system architecture, database design, and API development, and it is built incrementally.
