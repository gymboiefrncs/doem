# Limitations

Known limitations of DOEM. Some come from the design (no user accounts, browser-based visitor IDs).

## Design limitations

### Visitor identity

A Visitor ID is a random UUID stored in the visitor's browser (`localStorage`). It identifies a browser

- Clearing browser storage, or using private browsing, produces a new Visitor ID.
- A different browser or device is a different visitor. Cross-device and cross-browser tracking is not supported.
- People who share a browser are counted as one visitor.
- Visitor counts, returning-visitor figures, and session counts therefore describe tracked browser identities, not verified individuals.

### Personal data

DOEM does not ask for accounts or names, but it is **not anonymous**:

- `url`, `referrer`, `title`, and `properties` are stored exactly as the website sends them. Query strings, page titles, and custom properties can contain personal data.
- Visitor and session IDs are pseudonymous identifiers. They are not verified identities, but they do let one browser's activity be linked together.
- DOEM does not filter, redact, or expire this data. Website Owner decides what to send and are responsible for how they collect and use it.

### Analytics access

There are no user accounts. Website owner access is a **dashboard token** and a **recovery key**, generated once at registration.

- There is no email-based recovery.
- There is no multi-user access or account management.
- Credentials are only stored as hashes and cannot be shown again.

## Browser and SDK limitations

### Browser storage

The SDK depends on two browser stores: `localStorage` (Visitor and Session IDs) and IndexedDB (events waiting to be sent).

- Users can clear storage, and browsers can evict it or restrict it in privacy modes.
- If IndexedDB is unavailable, SDK initialization fails and nothing is tracked.
- Content blockers can prevent the script from loading at all.
- Events that are saved but not yet delivered are lost if storage is cleared.
- Unsent events are deleted after 24 hours. A visitor who stays offline longer than that, or a backend outage that lasts longer, loses them.

### Event delivery

- Tabs of the same site do not coordinate. Two tabs may send the same events. This is harmless because the backend ignores duplicates, but it wastes requests.
- Delivery is retried but not guaranteed. A failed request is retried with growing delays (up to about a minute). An event is still deleted if it is older than 24 hours, is rejected as not retryable, is rejected as retryable 3 times, or is in a batch the backend refuses with a permanent `4xx` error.
- The SDK drops an event larger than 5 KB, or one that cannot be serialized, when `track` is called. It logs an error and does not store it.
- When the page is hidden or closed, the SDK tries to send what it has, but the browser may stop the page first. Unsent events are kept and sent on the visitor's next visit, if that happens before they expire.

## Analytics accuracy

- Counts depend on the SDK loading and running. Visitors with blocked scripts or cleared storage are undercounted or recounted.
- Events dropped for the reasons listed under [Event delivery](#event-delivery) are not counted.
