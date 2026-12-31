import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eventService } from "../../../src/modules/event/event.service.js";
import { eventRepository } from "../../../src/modules/event/event.repository.js";
import { TransactionManager, withTransaction } from "../../../src/utils/with-transaction.js";
import { buildTestApp, countRows, createWebsite, resetDB, type TestApp } from "../../setup/app.js";
import { buildTrackEventInput, omit } from "../../setup/factories.js";

describe("eventService.trackBatch (service + real database)", () => {
  let app: TestApp;
  let txManager: TransactionManager;
  let service: ReturnType<typeof eventService>;
  let websiteId: string;

  const newWebsiteId = async () => (await createWebsite(app)).id;

  const ev = (overrides: Parameters<typeof buildTrackEventInput>[0] = {}) =>
    buildTrackEventInput({ websiteId, ...overrides });

  const batch = (events: ReturnType<typeof ev>[]) => service.trackBatch({ events });

  const count = (table: "visitors" | "sessions" | "events", forWebsiteId = websiteId) =>
    countRows(app, table, forWebsiteId);

  const rowsOf = async (sql: string, params: unknown[] = [websiteId]) =>
    (await app.pg.query(sql, params)).rows;

  beforeAll(async () => {
    app = await buildTestApp();
    txManager = { run: (operation) => withTransaction(app.pg, operation) };
    service = eventService(txManager, eventRepository());
  });

  beforeEach(async () => {
    await resetDB(app);
    websiteId = await newWebsiteId();
  });

  afterAll(() => app.close());

  describe("storing events", () => {
    it("accepts every event and persists one visitor, one session and all events", async () => {
      const base = ev();
      const events = [
        base,
        ev({ visitorId: base.visitorId, sessionId: base.sessionId, eventName: "click" }),
        ev({ visitorId: base.visitorId, sessionId: base.sessionId, eventName: "scroll" })
      ];

      const result = await batch(events);

      expect(result).toEqual({
        received: 3,
        accepted: 3,
        rejected: 0,
        result: events.map((e) => ({ eventId: e.eventId, status: "accepted" }))
      });
      expect(await count("visitors")).toBe(1);
      expect(await count("sessions")).toBe(1);
      expect(await count("events")).toBe(3);

      const sessions = await rowsOf("SELECT * FROM sessions WHERE website_id = $1");
      expect(sessions[0]).toMatchObject({
        session_id: base.sessionId,
        visitor_id: base.visitorId
      });
    });

    it("stores event fields exactly as sent", async () => {
      const input = ev({
        properties: { cart: { items: [1, 2, 3], coupon: null }, vip: true }
      });

      await batch([input]);

      const rows = await rowsOf("SELECT * FROM events WHERE website_id = $1");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        session_id: input.sessionId,
        event_id: input.eventId,
        event_name: input.eventName,
        properties: input.properties,
        url: input.url,
        title: input.title,
        referrer: input.referrer
      });
      expect(rows[0].occurred_at.getTime()).toBe(input.timestamp);
    });

    it("stores omitted optional fields as defaults without mixing up events in one batch", async () => {
      const bare = omit(ev(), "properties", "title", "referrer");
      const full = ev({ title: "Home", referrer: "https://example.org", properties: { a: 1 } });

      const result = await batch([bare, full]);

      expect(result.accepted).toBe(2);
      const rows = await rowsOf(
        "SELECT event_id, title, referrer, properties FROM events WHERE website_id = $1"
      );
      const byId = Object.fromEntries(rows.map((row) => [row.event_id, row]));
      expect(byId[bare.eventId]).toMatchObject({ title: null, referrer: null, properties: {} });
      expect(byId[full.eventId]).toMatchObject({
        title: "Home",
        referrer: "https://example.org",
        properties: { a: 1 }
      });
    });

    it("creates separate rows for different visitors and sessions in one batch", async () => {
      const [v1, v2] = [randomUUID(), randomUUID()];
      const events = [
        ev({ visitorId: v1, sessionId: randomUUID() }),
        ev({ visitorId: v1, sessionId: randomUUID() }), // second session, same visitor
        ev({ visitorId: v2, sessionId: randomUUID() })
      ];

      const result = await batch(events);

      expect(result.accepted).toBe(3);
      expect(await count("visitors")).toBe(2);
      expect(await count("sessions")).toBe(3);
      expect(await count("events")).toBe(3);
    });

    it("returns results in the same order as the input events", async () => {
      const events = Array.from({ length: 6 }, () => ev());

      const result = await batch(events);

      expect(result.result.map((r) => r.eventId)).toEqual(events.map((e) => e.eventId));
    });

    it("reuses a visitor and session created by an earlier batch", async () => {
      const base = ev();
      await batch([base]);

      const result = await batch([
        ev({ visitorId: base.visitorId, sessionId: base.sessionId, eventName: "next" })
      ]);

      expect(result.accepted).toBe(1);
      expect(await count("visitors")).toBe(1);
      expect(await count("sessions")).toBe(1);
      expect(await count("events")).toBe(2);
    });

    it("moves last_seen_at and last_activity_at forward on repeat activity", async () => {
      const base = ev();
      await batch([base]);
      const longAgo = new Date("2020-01-01T00:00:00Z");
      await app.pg.query("UPDATE visitors SET last_seen_at = $1 WHERE website_id = $2", [
        longAgo,
        websiteId
      ]);
      await app.pg.query("UPDATE sessions SET last_activity_at = $1 WHERE website_id = $2", [
        longAgo,
        websiteId
      ]);

      await batch([ev({ visitorId: base.visitorId, sessionId: base.sessionId })]);

      const [visitor] = await rowsOf("SELECT last_seen_at FROM visitors WHERE website_id = $1");
      const [session] = await rowsOf("SELECT last_activity_at FROM sessions WHERE website_id = $1");
      expect(visitor.last_seen_at.getTime()).toBeGreaterThan(longAgo.getTime());
      expect(session.last_activity_at.getTime()).toBeGreaterThan(longAgo.getTime());
    });

    it("keeps visitors, sessions and events of different websites apart", async () => {
      const otherWebsiteId = await newWebsiteId();
      const input = ev();

      const result = await batch([
        input,
        { ...input, websiteId: otherWebsiteId, eventId: randomUUID() }
      ]);

      expect(result.accepted).toBe(2);
      for (const table of ["visitors", "sessions", "events"] as const) {
        expect(await count(table, websiteId)).toBe(1);
        expect(await count(table, otherWebsiteId)).toBe(1);
      }
    });

    it("stores discovered property paths alongside accepted events", async () => {
      const input = ev({
        eventName: "product_viewed",
        properties: {
          productId: "product-123",
          price: 50000,
          user: {
            id: "user-123"
          },
          tags: ["sale", "featured"]
        }
      });

      const result = await batch([input]);

      expect(result).toMatchObject({
        received: 1,
        accepted: 1,
        rejected: 0
      });

      // Original event properties remain intact.
      const events = await rowsOf(
        `
          SELECT properties
          FROM events
          WHERE website_id = $1 AND event_id = $2
        `,
        [websiteId, input.eventId]
      );

      expect(events).toEqual([{ properties: input.properties }]);

      // Discovered property paths are persisted in the catalog.
      const paths = await rowsOf(
        `
          SELECT path, data_type
          FROM property_paths
          WHERE website_id = $1
            AND event_name = $2
        `,
        [websiteId, input.eventName]
      );

      expect(paths).toHaveLength(3);

      expect(paths).toEqual(
        expect.arrayContaining([
          { path: ["productId"], data_type: "string" },
          { path: ["price"], data_type: "number" },
          { path: ["user", "id"], data_type: "string" }
        ])
      );
    });

    it("stores an event over the event name limit without cataloging its properties", async () => {
      await app.pg.query(
        `
          INSERT INTO property_paths (website_id, event_name, path, data_type)
          SELECT $1, 'event_' || n, '{plan}', 'string'
          FROM generate_series(1, 100) AS n
        `,
        [websiteId]
      );
      const over = ev({ eventName: "one_too_many", properties: { plan: "free" } });
      const known = ev({ eventName: "event_1", properties: { price: 10 } });

      const result = await batch([over, known]);

      expect(result).toMatchObject({ accepted: 2, rejected: 0 });
      expect(await count("events")).toBe(2);

      const added = await rowsOf(
        `
          SELECT event_name, path
          FROM property_paths
          WHERE website_id = $1 AND (event_name = 'one_too_many' OR path = '{price}')
        `
      );
      expect(added).toEqual([{ event_name: "event_1", path: ["price"] }]);
    });
  });

  describe("duplicates and concurrency", () => {
    it("accepts but does not re-store an event that already exists", async () => {
      const input = ev({ eventName: "original" });
      await batch([input]);

      const result = await batch([{ ...input, eventName: "tampered" }]);

      expect(result).toMatchObject({ received: 1, accepted: 1, rejected: 0 });
      const rows = await rowsOf("SELECT event_name FROM events WHERE website_id = $1");
      expect(rows).toEqual([{ event_name: "original" }]);
    });

    it("stores one row, the first copy, when the same eventId appears twice in one batch", async () => {
      const input = ev();

      const result = await batch([input, { ...input, eventName: "second-copy" }]);

      expect(result).toMatchObject({ received: 2, accepted: 2, rejected: 0 });
      const rows = await rowsOf("SELECT event_name FROM events WHERE website_id = $1");
      expect(rows).toEqual([{ event_name: input.eventName }]);
    });

    it("stores new events and skips old ones when a batch mixes both", async () => {
      const existing = ev();
      await batch([existing]);
      const fresh = ev({ visitorId: existing.visitorId, sessionId: existing.sessionId });

      const result = await batch([existing, fresh]);

      expect(result.accepted).toBe(2);
      expect(await count("events")).toBe(2);
    });

    it("treats the same eventId on a different website as a new event", async () => {
      const otherWebsiteId = await newWebsiteId();
      const input = ev();

      const result = await batch([input, { ...input, websiteId: otherWebsiteId }]);

      expect(result.accepted).toBe(2);
      const rows = await rowsOf("SELECT 1 FROM events WHERE event_id = $1", [input.eventId]);
      expect(rows).toHaveLength(2);
    });

    it("stores exactly one copy when the same batch is sent concurrently", async () => {
      const events = [ev(), ev()];

      const results = await Promise.all([batch(events), batch(events), batch(events)]);

      for (const result of results) {
        expect(result).toMatchObject({ received: 2, accepted: 2, rejected: 0 });
      }
      expect(await count("events")).toBe(2);
      expect(await count("visitors")).toBe(2);
      expect(await count("sessions")).toBe(2);
    });

    it("does not deadlock when concurrent batches touch the same visitors and sessions in different orders", async () => {
      const pairs = Array.from({ length: 3 }, () => ({
        visitorId: randomUUID(),
        sessionId: randomUUID()
      }));
      const rotated = (shift: number) => [...pairs.slice(shift), ...pairs.slice(0, shift)];

      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          batch(rotated(i % pairs.length).map((pair) => ev(pair)))
        )
      );

      for (const result of results) expect(result).toMatchObject({ accepted: 3, rejected: 0 });
      expect(await count("visitors")).toBe(3);
      expect(await count("sessions")).toBe(3);
      expect(await count("events")).toBe(18);
    });
  });

  describe("per-event rejections", () => {
    const sessionMismatch = (eventId: string) => ({
      eventId,
      status: "rejected",
      code: "SESSION_VISITOR_MISMATCH",
      retryable: false,
      reason: "Session does not belong to the specified visitor."
    });

    it("rejects events for an unknown website, accepts the rest and stores nothing for the unknown one", async () => {
      const good = ev();
      const orphan = ev({ websiteId: randomUUID() });

      const result = await batch([orphan, good]);

      expect(result).toEqual({
        received: 2,
        accepted: 1,
        rejected: 1,
        result: [
          {
            eventId: orphan.eventId,
            status: "rejected",
            code: "WEBSITE_NOT_FOUND",
            retryable: false,
            reason: "Website not found."
          },
          { eventId: good.eventId, status: "accepted" }
        ]
      });
      expect(await count("events")).toBe(1);
      for (const table of ["events", "visitors", "sessions"] as const) {
        expect(await count(table, orphan.websiteId)).toBe(0);
      }
    });

    it("rejects an event whose session was claimed by another visitor earlier in the batch", async () => {
      const first = ev();
      const sameVisitor = ev({ visitorId: first.visitorId, sessionId: first.sessionId });
      const hijack = ev({ sessionId: first.sessionId, visitorId: randomUUID() });

      const result = await batch([first, sameVisitor, hijack]);

      expect(result.result).toEqual([
        { eventId: first.eventId, status: "accepted" },
        { eventId: sameVisitor.eventId, status: "accepted" },
        sessionMismatch(hijack.eventId)
      ]);
      expect(await rowsOf("SELECT visitor_id FROM sessions WHERE website_id = $1")).toEqual([
        { visitor_id: first.visitorId }
      ]);
      expect(await rowsOf("SELECT 1 FROM events WHERE event_id = $1", [hijack.eventId])).toEqual(
        []
      );
      expect(await count("events")).toBe(2);
    });

    it("gives the session to whichever visitor comes first in the batch", async () => {
      const sessionId = randomUUID();
      const a = ev({ sessionId, visitorId: randomUUID() });
      const b = ev({ sessionId, visitorId: randomUUID() });

      const result = await batch([b, a]);

      expect(result.result.map((r) => r.status)).toEqual(["accepted", "rejected"]);
      expect(await rowsOf("SELECT visitor_id FROM sessions WHERE website_id = $1")).toEqual([
        { visitor_id: b.visitorId }
      ]);
    });

    it("rejects an event whose session already belongs to another visitor in the database", async () => {
      const original = ev();
      await batch([original]);
      const hijack = ev({ sessionId: original.sessionId, visitorId: randomUUID() });
      const good = ev();

      const result = await batch([hijack, good]);

      expect(result.result).toEqual([
        sessionMismatch(hijack.eventId),
        { eventId: good.eventId, status: "accepted" }
      ]);
      expect(
        await rowsOf("SELECT visitor_id FROM sessions WHERE session_id = $1", [original.sessionId])
      ).toEqual([{ visitor_id: original.visitorId }]);
      expect(await rowsOf("SELECT 1 FROM events WHERE event_id = $1", [hijack.eventId])).toEqual(
        []
      );
    });

    it("reports each rejection against the right event when failures are mixed", async () => {
      const original = ev();
      await batch([original]);
      const unknownSite = ev({ websiteId: randomUUID() });
      const dbHijack = ev({ sessionId: original.sessionId, visitorId: randomUUID() });
      const good1 = ev();
      const batchHijack = ev({ sessionId: good1.sessionId, visitorId: randomUUID() });
      const good2 = ev({ visitorId: good1.visitorId, sessionId: good1.sessionId });

      const result = await batch([unknownSite, dbHijack, good1, batchHijack, good2]);

      expect(result).toMatchObject({ received: 5, accepted: 2, rejected: 3 });
      expect(result.result.map((r) => [r.eventId, r.status, "code" in r ? r.code : null])).toEqual([
        [unknownSite.eventId, "rejected", "WEBSITE_NOT_FOUND"],
        [dbHijack.eventId, "rejected", "SESSION_VISITOR_MISMATCH"],
        [good1.eventId, "accepted", null],
        [batchHijack.eventId, "rejected", "SESSION_VISITOR_MISMATCH"],
        [good2.eventId, "accepted", null]
      ]);
      expect(await count("events")).toBe(3); // original, good1, good2
    });

    it("writes nothing when every event is rejected", async () => {
      const result = await batch([
        ev({ websiteId: randomUUID() }),
        ev({ websiteId: randomUUID() })
      ]);

      expect(result).toMatchObject({ received: 2, accepted: 0, rejected: 2 });
      expect(await countRows(app, "events")).toBe(0);
      expect(await countRows(app, "sessions")).toBe(0);
      expect(await countRows(app, "visitors")).toBe(0);
    });
  });

  describe("atomicity", () => {
    // A repository that does its real work, then fails while saving the events, after the
    // visitors and sessions of the batch have already been written inside the transaction.
    const failingService = () =>
      eventService(txManager, {
        ...eventRepository(),
        insertEvents: async () => {
          throw new Error("disk full");
        }
      });

    it("rolls back the visitors and sessions of a batch whose events could not be saved", async () => {
      await expect(failingService().trackBatch({ events: [ev(), ev()] })).rejects.toThrow(
        "disk full"
      );

      expect(await count("visitors")).toBe(0);
      expect(await count("sessions")).toBe(0);
      expect(await count("events")).toBe(0);
    });

    it("leaves data from earlier batches untouched when a later batch fails", async () => {
      const earlier = ev();
      await batch([earlier]);

      await expect(failingService().trackBatch({ events: [ev()] })).rejects.toThrow("disk full");

      expect(await count("visitors")).toBe(1);
      expect(await count("sessions")).toBe(1);
      expect(await rowsOf("SELECT event_id FROM events WHERE website_id = $1")).toEqual([
        { event_id: earlier.eventId }
      ]);
    });
  });

  describe("property catalog", () => {
    const catalog = () =>
      rowsOf("SELECT event_name, path FROM property_paths WHERE website_id = $1 ORDER BY path");

    it("ignores the properties of an event that was already stored", async () => {
      const first = ev({ eventName: "signup", properties: { plan: "free" } });
      await batch([first]);

      const result = await batch([{ ...first, eventName: "other", properties: { extra: 1 } }]);

      expect(result).toMatchObject({ accepted: 1, rejected: 0 });
      expect(await catalog()).toEqual([{ event_name: "signup", path: ["plan"] }]);
    });

    it("catalogs only the first copy of an eventId repeated within a batch", async () => {
      const first = ev({ properties: { one: 1 } });

      await batch([first, { ...first, properties: { two: 2 } }]);

      expect(await catalog()).toEqual([{ event_name: "page_view", path: ["one"] }]);
    });

    it("catalogs an event whose eventId was sent in upper case", async () => {
      const input = ev({ eventId: randomUUID().toUpperCase(), properties: { plan: "free" } });

      await batch([input]);

      expect(await catalog()).toEqual([{ event_name: "page_view", path: ["plan"] }]);
    });

    it("keeps the events when the catalog cannot be updated", async () => {
      const repository = eventRepository();
      repository.insertPropertyPaths = async (client) => {
        await client.query("SELECT 1/0");
      };
      const errors: string[] = [];
      const failing = eventService(txManager, repository, {
        error: (_details, message) => errors.push(message)
      });

      const result = await failing.trackBatch({ events: [ev()] });

      expect(result).toMatchObject({ accepted: 1, rejected: 0 });
      expect(await count("events")).toBe(1);
      expect(await catalog()).toEqual([]);
      expect(errors).toEqual(["Failed to update the property catalog"]);
    });

    // holds each transaction open after it reads the catalog, so that concurrent reads overlap
    const sendTogether = async (...events: ReturnType<typeof ev>[]) => {
      const repository = eventRepository();
      const read = repository.findCatalogedEventNames;
      repository.findCatalogedEventNames = async (client, websiteIds) => {
        const names = await read(client, websiteIds);
        await new Promise((resolve) => setTimeout(resolve, 200));
        return names;
      };
      const slow = eventService(txManager, repository);
      await Promise.all(events.map((event) => slow.trackBatch({ events: [event] })));
    };

    const fill = (names: string, paths: string, total: number) =>
      app.pg.query(
        `
          INSERT INTO property_paths (website_id, event_name, path, data_type)
          SELECT $1, ${names}, ARRAY[${paths}], 'string'
          FROM generate_series(1, ${total}) AS n
        `,
        [websiteId]
      );

    it("does not let concurrent batches pass the path limit", async () => {
      await fill("'signup'", "'key_' || n", 199);

      await sendTogether(
        ev({ eventName: "signup", properties: { a: 1 } }),
        ev({ eventName: "signup", properties: { b: 1 } })
      );

      expect(await catalog()).toHaveLength(200);
    });

    it("does not let concurrent batches pass the event name limit", async () => {
      await fill("'event_' || n", "'plan'", 99);

      await sendTogether(ev({ eventName: "first" }), ev({ eventName: "second" }));

      expect(await catalog()).toHaveLength(100);
    });
  });

  describe("event times", () => {
    const hoursAgo = (hours: number) => Date.now() - hours * 60 * 60 * 1000;

    const times = async () => {
      const [row] = await rowsOf(
        `
          SELECT v.first_seen_at, v.last_seen_at, s.started_at, s.last_activity_at
          FROM visitors v
          JOIN sessions s USING (website_id, visitor_id)
          WHERE v.website_id = $1
        `
      );

      return {
        first: [row.first_seen_at.getTime(), row.started_at.getTime()],
        last: [row.last_seen_at.getTime(), row.last_activity_at.getTime()]
      };
    };

    it("dates a late visitor and session by the events, not by when they arrived", async () => {
      const early = ev({ timestamp: hoursAgo(40) });
      const later = ev({
        visitorId: early.visitorId,
        sessionId: early.sessionId,
        timestamp: hoursAgo(39)
      });

      await batch([later, early]);

      expect(await times()).toEqual({
        first: [early.timestamp, early.timestamp],
        last: [later.timestamp, later.timestamp]
      });
    });

    it("widens the range when batches arrive out of order", async () => {
      const middle = ev({ timestamp: hoursAgo(20) });
      const same = { visitorId: middle.visitorId, sessionId: middle.sessionId };
      const newest = ev({ ...same, timestamp: hoursAgo(1) });
      const oldest = ev({ ...same, timestamp: hoursAgo(30) });

      await batch([middle]);
      await batch([newest]);
      await batch([oldest]);

      expect(await times()).toEqual({
        first: [oldest.timestamp, oldest.timestamp],
        last: [newest.timestamp, newest.timestamp]
      });
    });
  });
});
