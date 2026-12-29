import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { describeRejection, type RejectionCode } from "@doem/shared";
import {
  buildResponse,
  collectVisitors,
  filterBySessionOwnership,
  filterByValidatedSessions,
  filterByValidation,
  filterByWebsite,
  type Rejections
} from "../../../src/modules/event/event.helper.js";
import { eventKey } from "../../../src/modules/event/event.repository.js";
import { buildTrackEventInput, omit } from "../../setup/factories.js";

const indexed = (events: ReturnType<typeof buildTrackEventInput>[]) =>
  events.map((event, index) => ({ event, index }));

describe("describeRejection", () => {
  // The SDK reads `retryable` to decide whether to resend, so these values are a wire contract.
  it.each<[RejectionCode, string]>([
    ["INVALID_EVENT", "Event failed validation."],
    ["WEBSITE_NOT_FOUND", "Website not found."],
    ["SESSION_VISITOR_MISMATCH", "Session does not belong to the specified visitor."]
  ])("describes %s as a permanent rejection", (code, reason) => {
    expect(describeRejection(code)).toEqual({ code, retryable: false, reason });
  });
});

describe("filterByValidation", () => {
  it("keeps valid events with their original index and rejects the rest as INVALID_EVENT", () => {
    const first = buildTrackEventInput();
    const invalid = { ...buildTrackEventInput(), eventName: "" };
    const last = buildTrackEventInput();
    const rejections: Rejections = new Map();

    const valid = filterByValidation([first, invalid, last], rejections);

    expect(valid.map(({ index }) => index)).toEqual([0, 2]);
    expect(valid.map(({ event }) => event.eventId)).toEqual([first.eventId, last.eventId]);
    expect([...rejections]).toEqual([[1, "INVALID_EVENT"]]);
  });

  it("rejects an event missing a required field", () => {
    const rejections: Rejections = new Map();

    const valid = filterByValidation([omit(buildTrackEventInput(), "url")], rejections);

    expect(valid).toEqual([]);
    expect(rejections.get(0)).toBe("INVALID_EVENT");
  });

  it("accepts an event without the optional fields", () => {
    const event = omit(buildTrackEventInput(), "properties", "title", "referrer");
    const rejections: Rejections = new Map();

    const valid = filterByValidation([event], rejections);

    expect(valid).toHaveLength(1);
    expect(rejections.size).toBe(0);
  });
});

describe("filterByWebsite", () => {
  it("keeps events of existing websites and rejects the rest as WEBSITE_NOT_FOUND", () => {
    const known = buildTrackEventInput();
    const unknown = buildTrackEventInput();
    const rejections: Rejections = new Map();

    const kept = filterByWebsite(indexed([known, unknown]), new Set([known.websiteId]), rejections);

    expect(kept.map(({ event }) => event.eventId)).toEqual([known.eventId]);
    expect([...rejections]).toEqual([[1, "WEBSITE_NOT_FOUND"]]);
  });
});

describe("filterBySessionOwnership", () => {
  it("keeps every event of a session that one visitor owns", () => {
    const first = buildTrackEventInput();
    const second = buildTrackEventInput({
      websiteId: first.websiteId,
      sessionId: first.sessionId,
      visitorId: first.visitorId
    });
    const rejections: Rejections = new Map();

    const { validEvents, sessions } = filterBySessionOwnership(
      indexed([first, second]),
      rejections
    );

    expect(validEvents).toHaveLength(2);
    expect(sessions.size).toBe(1);
    expect(rejections.size).toBe(0);
  });

  it("gives a session to the first visitor that claims it and rejects the others", () => {
    const first = buildTrackEventInput();
    const hijack = buildTrackEventInput({
      websiteId: first.websiteId,
      sessionId: first.sessionId,
      visitorId: randomUUID()
    });
    const rejections: Rejections = new Map();

    const { validEvents, sessions } = filterBySessionOwnership(
      indexed([first, hijack]),
      rejections
    );

    expect(validEvents.map(({ event }) => event.eventId)).toEqual([first.eventId]);
    expect([...sessions.values()]).toEqual([
      {
        websiteId: first.websiteId,
        sessionId: first.sessionId,
        visitorId: first.visitorId,
        firstAt: first.timestamp,
        lastAt: first.timestamp
      }
    ]);
    expect([...rejections]).toEqual([[1, "SESSION_VISITOR_MISMATCH"]]);
  });

  it("does not treat the same session id on two websites as one session", () => {
    const sessionId = randomUUID();
    const a = buildTrackEventInput({ sessionId });
    const b = buildTrackEventInput({ sessionId });
    const rejections: Rejections = new Map();

    const { validEvents, sessions } = filterBySessionOwnership(indexed([a, b]), rejections);

    expect(validEvents).toHaveLength(2);
    expect(sessions.size).toBe(2);
    expect(rejections.size).toBe(0);
  });
});

describe("collectVisitors", () => {
  it("returns one visitor per website, however many events they sent", () => {
    const first = buildTrackEventInput();
    const repeat = buildTrackEventInput({ websiteId: first.websiteId, visitorId: first.visitorId });

    const visitors = collectVisitors(indexed([first, repeat]));

    expect([...visitors.values()]).toEqual([
      {
        websiteId: first.websiteId,
        visitorId: first.visitorId,
        firstAt: Math.min(first.timestamp, repeat.timestamp),
        lastAt: Math.max(first.timestamp, repeat.timestamp)
      }
    ]);
  });

  it("keeps the same visitor id on two websites as two visitors", () => {
    const visitorId = randomUUID();

    const visitors = collectVisitors(
      indexed([buildTrackEventInput({ visitorId }), buildTrackEventInput({ visitorId })])
    );

    expect(visitors.size).toBe(2);
  });
});

describe("filterByValidatedSessions", () => {
  it("rejects events whose session the database did not confirm", () => {
    const confirmed = buildTrackEventInput();
    const refused = buildTrackEventInput();
    const rejections: Rejections = new Map();
    const validSessions = new Set([eventKey(confirmed.websiteId, confirmed.sessionId)]);

    const kept = filterByValidatedSessions(
      indexed([confirmed, refused]),
      validSessions,
      rejections
    );

    expect(kept.map(({ event }) => event.eventId)).toEqual([confirmed.eventId]);
    expect([...rejections]).toEqual([[1, "SESSION_VISITOR_MISMATCH"]]);
  });
});

describe("buildResponse", () => {
  it("reports accepted events without rejection details", () => {
    const event = buildTrackEventInput();

    expect(buildResponse([event], new Map())).toEqual({
      received: 1,
      accepted: 1,
      rejected: 0,
      result: [{ eventId: event.eventId, status: "accepted" }]
    });
  });

  it("reports a rejected event with its code, reason and retryable flag", () => {
    const event = buildTrackEventInput();

    expect(buildResponse([event], new Map([[0, "WEBSITE_NOT_FOUND"]]))).toEqual({
      received: 1,
      accepted: 0,
      rejected: 1,
      result: [
        {
          eventId: event.eventId,
          status: "rejected",
          code: "WEBSITE_NOT_FOUND",
          retryable: false,
          reason: "Website not found."
        }
      ]
    });
  });

  it("matches each rejection to its event by position and counts both kinds", () => {
    const [a, b, c] = [buildTrackEventInput(), buildTrackEventInput(), buildTrackEventInput()];

    const response = buildResponse([a, b, c], new Map([[1, "INVALID_EVENT"]]));

    expect(response).toMatchObject({ received: 3, accepted: 2, rejected: 1 });
    expect(response.result.map(({ eventId, status }) => [eventId, status])).toEqual([
      [a.eventId, "accepted"],
      [b.eventId, "rejected"],
      [c.eventId, "accepted"]
    ]);
  });
});
