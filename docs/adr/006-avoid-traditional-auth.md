---
status: accepted
date: 2026-11-29
---

# Use credential-based website ownership instead of traditional user authentication

## Context and Problem Statement

DOEM needs a way to establish website ownership so that website owners can access and manage their registered websites.

Traditional authentication would require user accounts and an authentication flow, which could take significant development time. It would also add a sign-up step before users could use the product.

The primary goal is to focus development effort on DOEM's analytics functionality, so a full account-based authentication system was not considered necessary for the initial version.

How should DOEM establish website ownership?

## Decision Drivers

- Keep the initial development scope small.
- Reduce friction for website owners registering and using DOEM.
- Direct development effort toward analytics functionality instead of account management.

## Considered Options

- Credential-based website ownership
- Traditional user authentication

## Decision Outcome

Chosen option: "Credential-based website ownership", because it removes the need for user accounts, reduces user friction, and keeps development focused on the core analytics product.

When a website is registered, DOEM generates a dashboard token and a recovery key. These credentials are given to the website owner and are used to establish ownership and support ownership recovery, without a traditional user account.

### Consequences

- Good, because no account registration or login flow is required.
- Good, because the initial implementation scope is smaller.
- Good, because registering a website has less friction.
- Good, because development effort stays focused on the analytics product.
- Bad, because website owners are responsible for storing their credentials securely.
- Bad, because losing the required credentials can complicate ownership recovery.
- Bad, because credential management and recovery must be handled carefully.
- Bad, because the system provides no traditional user identity or account-level management.

## Pros and Cons of the Options

### Credential-based website ownership

- Good, because it avoids spending weeks on an authentication system.
- Good, because owners can register and use DOEM without signing up.
- Good, because it keeps focus on the core product.
- Bad, because owners must keep their credentials safe.
- Bad, because there is no user identity or account-level management.

### Traditional user authentication

Implement user registration, login, and account management.

- Good, because it provides a conventional identity and authentication system.
- Bad, because it increases development scope.
- Bad, because it adds friction for users.
