import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, countRows, createWebsite, resetDB, type TestApp } from "../../setup/app.js";
import { buildTrackEventInput, omit } from "../../setup/factories.js";

const ENDPOINT = "/api/v1/events";

type EventInput = ReturnType<typeof buildTrackEventInput>;

// Row-level behaviour (what is stored, deduplication, rollback) is covered by the integration
// tests. These tests cover the HTTP contract: status codes, request validation, response shape.
describe(`POST ${ENDPOINT}`, () => {
  let app: TestApp;
  let websiteId: string;

  const ev = (overrides: Partial<EventInput> = {}) =>
    buildTrackEventInput({ websiteId, ...overrides });

  const trackBatch = (events: object[]) =>
    app.inject({ method: "POST", url: ENDPOINT, payload: { events } });

  const send = (payload: object) => app.inject({ method: "POST", url: ENDPOINT, payload });

  const countEvents = () => countRows(app, "events");

  beforeAll(async () => {
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await resetDB(app);
    websiteId = (await createWebsite(app)).id;
  });

  afterAll(() => app.close());

  describe("202: accepted", () => {
    it("accepts a valid event and stores it", async () => {
      const event = ev();

      const response = await trackBatch([event]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        received: 1,
        accepted: 1,
        rejected: 0,
        result: [{ eventId: event.eventId, status: "accepted" }]
      });
      expect(await countEvents()).toBe(1);
    });

    it("accepts a batch of exactly 10 events, the largest allowed", async () => {
      const events = Array.from({ length: 10 }, () => ev());

      const response = await trackBatch(events);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ received: 10, accepted: 10, rejected: 0 });
      expect(await countEvents()).toBe(10);
    });

    it("accepts events without the optional fields", async () => {
      const event = omit(ev(), "properties", "title", "referrer");

      const response = await trackBatch([event]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ received: 1, accepted: 1, rejected: 0 });
    });

    it("accepts an event that was already stored, so a retry is safe", async () => {
      const event = ev();
      await trackBatch([event]);

      const response = await trackBatch([event]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ received: 1, accepted: 1, rejected: 0 });
      expect(await countEvents()).toBe(1);
    });
  });

  describe("202: per-event rejections", () => {
    it("rejects an event for an unknown website but accepts the rest", async () => {
      const good = ev();
      const orphan = ev({ websiteId: randomUUID() });

      const response = await trackBatch([orphan, good]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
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
      expect(await countEvents()).toBe(1);
    });

    it("rejects an event whose session belongs to another visitor but accepts the rest", async () => {
      const original = ev();
      await trackBatch([original]);
      const hijack = ev({ sessionId: original.sessionId, visitorId: randomUUID() });
      const good = ev();

      const response = await trackBatch([hijack, good]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        received: 2,
        accepted: 1,
        rejected: 1,
        result: [
          {
            eventId: hijack.eventId,
            status: "rejected",
            code: "SESSION_VISITOR_MISMATCH",
            retryable: false,
            reason: "Session does not belong to the specified visitor."
          },
          { eventId: good.eventId, status: "accepted" }
        ]
      });
      expect(await countEvents()).toBe(2); // original + good
    });

    it("still answers 202 when every event is rejected", async () => {
      const response = await trackBatch([
        ev({ websiteId: randomUUID() }),
        ev({ websiteId: randomUUID() })
      ]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ received: 2, accepted: 0, rejected: 2 });
      expect(await countEvents()).toBe(0);
    });
  });

  describe("202: invalid events", () => {
    it("rejects an invalid event with INVALID_EVENT instead of failing the request", async () => {
      const invalid = {
        eventId: randomUUID(),
        websiteId: "not-a-uuid",
        visitorId: "not-a-uuid",
        sessionId: "not-a-uuid",
        eventName: "",
        url: "not-a-url",
        timestamp: -1
      };

      const response = await trackBatch([invalid]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        received: 1,
        accepted: 0,
        rejected: 1,
        result: [
          {
            eventId: invalid.eventId,
            status: "rejected",
            code: "INVALID_EVENT",
            retryable: false,
            reason: "Event failed validation."
          }
        ]
      });
      expect(await countEvents()).toBe(0);
    });

    it.each(["websiteId", "visitorId", "sessionId", "eventName", "url", "timestamp"] as const)(
      "rejects an event missing %s",
      async (field) => {
        const event = omit(ev(), field);

        const response = await trackBatch([event]);

        expect(response.statusCode).toBe(202);
        expect(response.json().result).toEqual([
          expect.objectContaining({
            eventId: event.eventId,
            status: "rejected",
            code: "INVALID_EVENT",
            retryable: false
          })
        ]);
        expect(await countEvents()).toBe(0);
      }
    );

    it.each<[string, Partial<EventInput>]>([
      ["a visitorId that is not a UUID", { visitorId: "visitor-1" }],
      ["an empty eventName", { eventName: "" }],
      ["a url that is not a URL", { url: "not-a-url" }],
      ["a negative timestamp", { timestamp: -1 }],
      ["a timestamp with decimals", { timestamp: 1.5 }]
    ])("rejects an event with %s", async (_name, overrides) => {
      const event = ev(overrides);

      const response = await trackBatch([event]);

      expect(response.statusCode).toBe(202);
      expect(response.json().result[0]).toMatchObject({
        eventId: event.eventId,
        status: "rejected",
        code: "INVALID_EVENT"
      });
      expect(await countEvents()).toBe(0);
    });

    it("rejects only the invalid event and stores the rest of the batch", async () => {
      const first = ev();
      const invalid = ev({ eventName: "" });
      const last = ev();

      const response = await trackBatch([first, invalid, last]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ received: 3, accepted: 2, rejected: 1 });
      expect(
        response
          .json()
          .result.map((r: { eventId: string; status: string }) => [r.eventId, r.status])
      ).toEqual([
        [first.eventId, "accepted"],
        [invalid.eventId, "rejected"],
        [last.eventId, "accepted"]
      ]);
      expect(await countEvents()).toBe(2);
    });
  });

  describe("400: invalid request", () => {
    // Without a valid eventId the response could not say which event was rejected, so the
    // whole request is refused instead of rejecting one event.
    it.each<[string, (event: EventInput) => object]>([
      ["an eventId that is not a UUID", (event) => ({ ...event, eventId: "not-a-uuid" })],
      ["no eventId", (event) => omit(event, "eventId")]
    ])(
      "refuses a batch with an event that has %s and names its position",
      async (_name, break_) => {
        const response = await trackBatch([ev(), break_(ev())]);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          title: "Bad Request",
          detail: "Validation failed",
          validationErrors: expect.arrayContaining([
            expect.objectContaining({ path: expect.stringContaining("/events/1") })
          ])
        });
        expect(await countEvents()).toBe(0);
      }
    );

    it("refuses an empty events array", async () => {
      const response = await trackBatch([]);

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        validationErrors: expect.arrayContaining([
          expect.objectContaining({ message: "At least one event is required" })
        ])
      });
    });

    it("refuses a batch of more than 10 events and stores none of them", async () => {
      const response = await trackBatch(Array.from({ length: 11 }, () => ev()));

      expect(response.statusCode).toBe(400);
      expect(await countEvents()).toBe(0);
    });

    it.each<[string, object]>([
      ["a body without an events array", {}],
      ["events that is not an array", { events: buildTrackEventInput() }],
      ["a single event without the events wrapper", buildTrackEventInput()]
    ])("refuses %s", async (_name, payload) => {
      const response = await send(payload);

      expect(response.statusCode).toBe(400);
    });

    it("refuses a request with no body", async () => {
      const response = await app.inject({ method: "POST", url: ENDPOINT });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("text the database cannot store", () => {
    it.each([
      ["a null character in a property value", { properties: { a: "bad\u0000" } }],
      ["a null character in a property key", { properties: { "bad\u0000": 1 } }],
      ["a null character deep in a property", { properties: { a: [{ b: "\u0000" }] } }],
      ["a null character in the title", { title: "bad\u0000" }],
      ["half of a surrogate pair", { properties: { a: "\ud800" } }]
    ])("rejects only the event with %s", async (_, overrides) => {
      const good = ev({ properties: { emoji: "\ud83d\ude00" } });

      const response = await trackBatch([good, ev(overrides)]);

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({
        accepted: 1,
        rejected: 1,
        result: [{ status: "accepted" }, { status: "rejected", code: "INVALID_EVENT" }]
      });
      expect(await countEvents()).toBe(1);
    });

    it("accepts properties 8 levels deep and rejects 9", async () => {
      // `properties` is the first level, and each array adds one
      const levels = (total: number) => {
        let value: unknown = "leaf";
        for (let level = 1; level < total; level++) value = [value];
        return { a: value };
      };

      const response = await trackBatch([
        ev({ properties: levels(8) }),
        ev({ properties: levels(9) })
      ]);

      expect(response.json()).toMatchObject({
        result: [{ status: "accepted" }, { status: "rejected", code: "INVALID_EVENT" }]
      });
    });

    it("rejects only the event whose properties are nested too deeply", async () => {
      // written as text, because serializing it here would overflow the test's own stack
      const nested = "[".repeat(20000) + "]".repeat(20000);
      const deep = JSON.stringify(ev({ properties: { a: 0 } })).replace('"a":0', `"a":${nested}`);

      const response = await app.inject({
        method: "POST",
        url: ENDPOINT,
        payload: `{"events":[${JSON.stringify(ev())},${deep}]}`,
        headers: { "content-type": "application/json" }
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ accepted: 1, rejected: 1 });
      expect(await countEvents()).toBe(1);
    });
  });

  describe("client errors", () => {
    it("returns 413 for a body over the size limit", async () => {
      const response = await trackBatch([ev({ properties: { a: "x".repeat(70000) } })]);

      expect(response.statusCode).toBe(413);
      expect(response.json()).toMatchObject({ status: 413, title: "Payload Too Large" });
    });

    it("returns 415 for an unsupported content type", async () => {
      const response = await app.inject({
        method: "POST",
        url: ENDPOINT,
        payload: "x",
        headers: { "content-type": "application/xml" }
      });

      expect(response.statusCode).toBe(415);
      expect(response.json()).toMatchObject({ status: 415, title: "Unsupported Media Type" });
    });
  });

  describe("upper case ids", () => {
    it("accepts them, and answers with the eventId as it was sent", async () => {
      const event = ev();
      const upper = {
        ...event,
        eventId: event.eventId.toUpperCase(),
        websiteId: event.websiteId.toUpperCase(),
        visitorId: event.visitorId.toUpperCase(),
        sessionId: event.sessionId.toUpperCase()
      };

      const response = await trackBatch([upper]);

      expect(response.json().result).toEqual([{ eventId: upper.eventId, status: "accepted" }]);
      expect(await countEvents()).toBe(1);
    });
  });
});
