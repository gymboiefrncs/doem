import { randomUUID } from "node:crypto";
import type { TestApp } from "./app.js";

/*
 * Rows are inserted directly because the dashboard reads filter on `sessions.started_at` and
 * `visitors.first_seen_at`, which tests need to set freely, beyond the range that ingestion accepts.
 */

export const seedVisitor = async (
  app: TestApp,
  websiteId: string,
  firstSeenAt = "2026-03-02T00:00:00Z"
) => {
  const visitorId = randomUUID();
  await app.pg.query(
    "INSERT INTO visitors (website_id, visitor_id, first_seen_at) VALUES ($1, $2, $3)",
    [websiteId, visitorId, firstSeenAt]
  );
  return visitorId;
};

export const seedSession = async (
  app: TestApp,
  websiteId: string,
  startedAt = "2026-03-02T10:00:00Z",
  visitorId?: string
) => {
  const owner = visitorId ?? (await seedVisitor(app, websiteId, startedAt));
  const sessionId = randomUUID();
  await app.pg.query(
    "INSERT INTO sessions (website_id, session_id, visitor_id, started_at) VALUES ($1, $2, $3, $4)",
    [websiteId, sessionId, owner, startedAt]
  );
  return sessionId;
};

export const seedEvent = async (
  app: TestApp,
  websiteId: string,
  sessionId: string,
  {
    eventName = "page_view",
    url = "https://example.com/",
    referrer = null as string | null,
    occurredAt = "2026-03-02T10:00:00Z",
    properties = {} as object
  } = {}
) => {
  await app.pg.query(
    `INSERT INTO events (website_id, session_id, event_id, event_name, url, referrer, occurred_at, properties)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [websiteId, sessionId, randomUUID(), eventName, url, referrer, occurredAt, properties]
  );
};
