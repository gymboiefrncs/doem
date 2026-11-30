import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { describeRejection, rejectionCodes, type RejectionCode } from "@doem/shared";
import {
  buildResponse,
  filterBySessionOwnership,
  filterByValidation,
  filterByWebsite,
  type Rejections
} from "../../src/modules/event/event.helper.js";
import { eventService } from "../../src/modules/event/event.service.js";
import type { eventRepository } from "../../src/modules/event/event.repository.js";
import { buildTrackEventInput } from "../setup/factories.js";

const indexed = (events: ReturnType<typeof buildTrackEventInput>[]) =>
  events.map((event, index) => ({ event, index }));

describe("rejection codes", () => {
  it.each(Object.keys(rejectionCodes) as RejectionCode[])(
    "describes %s from the registry",
    (code) => {
      expect(describeRejection(code)).toEqual({
        code,
        retryable: rejectionCodes[code].retryable,
        reason: rejectionCodes[code].reason
      });
    }
  );

  it("marks every current rule as not retryable", () => {
    for (const { retryable } of Object.values(rejectionCodes)) {
      expect(retryable).toBe(false);
    }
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
    const { url, ...missingUrl } = buildTrackEventInput();
    const rejections: Rejections = new Map();

    const valid = filterByValidation([missingUrl], rejections);

    expect(valid).toEqual([]);
    expect(rejections.get(0)).toBe("INVALID_EVENT");
  });
});

describe("rule rejection codes", () => {
  it("filterByWebsite rejects unknown websites with WEBSITE_NOT_FOUND", () => {
    const known = buildTrackEventInput();
    const unknown = buildTrackEventInput();
    const rejections: Rejections = new Map();

    const kept = filterByWebsite(indexed([known, unknown]), new Set([known.websiteId]), rejections);

    expect(kept).toHaveLength(1);
    expect([...rejections]).toEqual([[1, "WEBSITE_NOT_FOUND"]]);
  });

  it("filterBySessionOwnership rejects a session claimed by another visitor with SESSION_VISITOR_MISMATCH", () => {
    const first = buildTrackEventInput();
    const hijack = buildTrackEventInput({
      websiteId: first.websiteId,
      sessionId: first.sessionId,
      visitorId: randomUUID()
    });
    const rejections: Rejections = new Map();

    const { validEvents } = filterBySessionOwnership(indexed([first, hijack]), rejections);

    expect(validEvents).toHaveLength(1);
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

  it.each(Object.keys(rejectionCodes) as RejectionCode[])(
    "derives code, retryable and reason for %s from the registry",
    (code) => {
      const event = buildTrackEventInput();

      const response = buildResponse([event], new Map([[0, code]]));

      expect(response).toEqual({
        received: 1,
        accepted: 0,
        rejected: 1,
        result: [
          {
            eventId: event.eventId,
            status: "rejected",
            code,
            retryable: rejectionCodes[code].retryable,
            reason: rejectionCodes[code].reason
          }
        ]
      });
    }
  );
});

describe("eventService.trackBatch (stubbed repository)", () => {
  const client = {} as PoolClient;
  const txManager = { run: <T>(callback: (client: PoolClient) => Promise<T>) => callback(client) };

  const buildRepo = (websiteIds: string[]) => {
    const repo = {
      findExistingWebsites: vi.fn(async () => new Set(websiteIds)),
      upsertVisitors: vi.fn(async () => {}),
      upsertSessions: vi.fn(
        async (_client: PoolClient, rows: { websiteId: string; sessionId: string }[]) =>
          new Set(rows.map((row) => `${row.websiteId}:${row.sessionId}`))
      ),
      insertEvents: vi.fn(async () => new Set<string>())
    };
    return repo as typeof repo & ReturnType<typeof eventRepository>;
  };

  it("does not let an invalid event reach the database or fail the valid ones", async () => {
    const good = buildTrackEventInput();
    const invalid = { ...buildTrackEventInput({ websiteId: randomUUID() }), url: "not-a-url" };
    const repo = buildRepo([good.websiteId]);

    const result = await eventService(txManager, repo).trackBatch({ events: [invalid, good] });

    expect(repo.findExistingWebsites).toHaveBeenCalledWith(client, [good.websiteId]);
    expect(repo.insertEvents).toHaveBeenCalledWith(client, [good]);
    expect(result).toEqual({
      received: 2,
      accepted: 1,
      rejected: 1,
      result: [
        {
          eventId: invalid.eventId,
          status: "rejected",
          code: "INVALID_EVENT",
          retryable: false,
          reason: "Event failed validation."
        },
        { eventId: good.eventId, status: "accepted" }
      ]
    });
  });

  it("writes nothing when every event is invalid", async () => {
    const invalid = { ...buildTrackEventInput(), eventName: "" };
    const repo = buildRepo([]);

    const result = await eventService(txManager, repo).trackBatch({ events: [invalid] });

    expect(repo.insertEvents).not.toHaveBeenCalled();
    expect(result).toMatchObject({ received: 1, accepted: 0, rejected: 1 });
  });
});
