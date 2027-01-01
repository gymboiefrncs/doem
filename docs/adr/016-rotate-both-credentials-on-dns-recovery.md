---
status: accepted
date: 2027-01-01
---

# Rotate both credentials when the recovery key is lost or compromised

## Context and Problem Statement

Website owners have no account. They hold a dashboard token and a recovery key. The recovery key replaces a lost token. An owner who has lost the recovery key, or believes someone else has it, proves control of the domain with a DNS record instead.

Which credentials should that recovery replace?

## Decision Drivers

- A key that may be in someone else's hands must stop working.
- Whoever had the recovery key could already have replaced the dashboard token.
- The owner should end up as the only holder of any working credential.

## Considered Options

- Rotate both the recovery key and the dashboard token
- Rotate only the recovery key

## Decision Outcome

Chosen option: "Rotate both the recovery key and the dashboard token", because a recovery key can be used to obtain a dashboard token. If the key has leaked, the current token cannot be trusted either. DOEM cannot tell a lost key from a stolen one, so it treats both the same way.

This does not apply when only the dashboard token is lost and the owner still has the recovery key. Then only the token is replaced.

### Consequences

- Good, because every credential that existed before the recovery stops working, including signed-in sessions.
- Good, because one procedure covers a lost key, a stolen key and the loss of both credentials.
- Bad, because an owner who only misplaced the key must also replace a token that still worked, wherever it is saved.
- Bad, because anyone who controls the domain's DNS can take over access to the website and its past data.

## Pros and Cons of the Options

### Rotate both the recovery key and the dashboard token

- Good, because nothing obtained with the old key remains usable.
- Bad, because the owner has two new credentials to store.

### Rotate only the recovery key

- Good, because the owner's saved token keeps working.
- Bad, because a token obtained with a stolen key would keep working.
