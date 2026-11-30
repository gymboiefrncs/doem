import {
  describeRejection,
  trackEventSchema,
  type RejectionCode,
  type TrackEventBatchResponse,
  type TrackEventEnvelopeInput,
  type TrackEventInput
} from "@doem/shared";
import { eventKey, SessionRow, VisitorRow } from "./event.repository.js";

export type Rejections = Map<number, RejectionCode>;
type IndexedEvents = { event: TrackEventInput; index: number };
type ValidEventSessions = { validEvents: IndexedEvents[]; sessions: Map<string, SessionRow> };

/**
 * Validates each event on its own, so one malformed event does not fail the batch.
 * Indexes refer to positions in the original request.
 */
export const filterByValidation = (
  rawEvents: TrackEventEnvelopeInput["events"],
  rejections: Rejections
): IndexedEvents[] => {
  const valid: IndexedEvents[] = [];

  rawEvents.forEach((raw, index) => {
    const parsed = trackEventSchema.safeParse(raw);
    if (parsed.success) {
      valid.push({ event: parsed.data, index });
    } else {
      rejections.set(index, "INVALID_EVENT");
    }
  });

  return valid;
};

export const filterByWebsite = (
  items: IndexedEvents[],
  existing: Set<string>,
  rejections: Rejections
): IndexedEvents[] =>
  items.filter(({ event, index }) => {
    if (existing.has(event.websiteId)) return true;
    rejections.set(index, "WEBSITE_NOT_FOUND");
    return false;
  });

export const filterBySessionOwnership = (
  items: IndexedEvents[],
  rejections: Rejections
): ValidEventSessions => {
  const sessions = new Map<string, SessionRow>();
  const validEvents: IndexedEvents[] = [];

  for (const item of items) {
    const { event, index } = item;
    const key = eventKey(event.websiteId, event.sessionId);
    const existingSession = sessions.get(key);

    if (existingSession && existingSession.visitorId !== event.visitorId) {
      rejections.set(index, "SESSION_VISITOR_MISMATCH");
      continue;
    }

    if (!existingSession) {
      sessions.set(key, {
        websiteId: event.websiteId,
        visitorId: event.visitorId,
        sessionId: event.sessionId
      });
    }

    validEvents.push(item);
  }
  return { validEvents, sessions };
};

export const collectVisitors = (items: IndexedEvents[]): Map<string, VisitorRow> => {
  const visitors = new Map<string, VisitorRow>();

  for (const { event } of items) {
    const key = eventKey(event.websiteId, event.visitorId);

    visitors.set(key, {
      websiteId: event.websiteId,
      visitorId: event.visitorId
    });
  }
  return visitors;
};

export const filterByValidatedSessions = (
  items: IndexedEvents[],
  validSessions: Set<string>,
  rejections: Rejections
): IndexedEvents[] =>
  items.filter(({ event, index }) => {
    const key = eventKey(event.websiteId, event.sessionId);
    if (validSessions.has(key)) return true;
    rejections.set(index, "SESSION_VISITOR_MISMATCH");
    return false;
  });

export const buildResponse = (
  events: TrackEventEnvelopeInput["events"],
  rejections: Rejections
): TrackEventBatchResponse => {
  const result = events.map((event, index) => {
    const rejectionCode = rejections.get(index);

    return rejectionCode
      ? { eventId: event.eventId, status: "rejected" as const, ...describeRejection(rejectionCode) }
      : { eventId: event.eventId, status: "accepted" as const };
  });

  return {
    received: events.length,
    accepted: events.length - rejections.size,
    rejected: rejections.size,
    result
  };
};
