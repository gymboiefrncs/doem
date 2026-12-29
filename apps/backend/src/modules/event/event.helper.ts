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

// Postgres cannot store a null character or an unpaired surrogate
const UNSTORABLE_TEXT = /\u0000|\p{Surrogate}/u;
// far beyond any real payload, but well within what JSON serialization and jsonb can handle
const MAX_NESTING = 100;

const isStorable = (event: TrackEventInput): boolean => {
  // walked with a stack, so deep nesting cannot overflow the call stack
  const pending: [value: unknown, depth: number][] = [[event, 0]];

  while (pending.length > 0) {
    const [value, depth] = pending.pop()!;

    if (typeof value === "string" && UNSTORABLE_TEXT.test(value)) return false;
    if (typeof value !== "object" || value === null) continue;
    if (depth > MAX_NESTING) return false;

    for (const [key, child] of Object.entries(value)) {
      pending.push([key, depth + 1], [child, depth + 1]);
    }
  }

  return true;
};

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
    if (parsed.success && isStorable(parsed.data)) {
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

const widenRange = (range: { firstAt: number; lastAt: number } | undefined, time: number) => ({
  firstAt: Math.min(range?.firstAt ?? time, time),
  lastAt: Math.max(range?.lastAt ?? time, time)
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

    sessions.set(key, {
      websiteId: event.websiteId,
      visitorId: event.visitorId,
      sessionId: event.sessionId,
      ...widenRange(existingSession, event.timestamp)
    });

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
      visitorId: event.visitorId,
      ...widenRange(visitors.get(key), event.timestamp)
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

/** The events that were actually stored: duplicates are left out, keeping the first copy. */
export const filterInsertedEvents = (
  items: IndexedEvents[],
  insertedKeys: Set<string>
): IndexedEvents[] => {
  const remaining = new Set(insertedKeys);

  // the database returns UUIDs in lower case, whatever case they were sent in
  return items.filter(({ event }) =>
    remaining.delete(eventKey(event.websiteId, event.eventId.toLowerCase()))
  );
};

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
export type PathType = "string" | "number" | "boolean";

export interface DiscoveredPath {
  websiteId: string;
  eventName: string;
  path: string[];
  dataType: PathType;
}

interface DiscoveryLimits {
  maxDepth: number;
  maxKeys: number;
  maxKeyLength: number;
}

const DEFAULT_LIMITS: DiscoveryLimits = {
  maxDepth: 4,
  maxKeys: 100,
  maxKeyLength: 64
};

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (typeof val !== "object" || val === null || Array.isArray(val)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(val);
  return prototype === Object.prototype || prototype === null;
}

function getPrimitiveType(value: unknown): "string" | "number" | "boolean" | null {
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number" && Number.isFinite(value)) return "number";

  return null;
}

export function collectPropertyPaths(
  acceptedEvents: IndexedEvents[],
  limits: DiscoveryLimits = DEFAULT_LIMITS
): DiscoveredPath[] {
  const results: DiscoveredPath[] = [];
  const seen = new Set<string>();

  function addUnique(
    websiteId: string,
    eventName: string,
    path: string[],
    dataType: PathType
  ): void {
    const dedupeKey = JSON.stringify([websiteId, eventName, path, dataType]);

    if (seen.has(dedupeKey)) return;

    seen.add(dedupeKey);
    results.push({ websiteId, eventName, path, dataType });
  }

  for (const { event } of acceptedEvents) {
    const properties = event.properties ?? {};

    let keyCount = 0;
    let limitReached = false;

    function walk(current: Record<string, unknown>, parentPath: string[], depth: number): void {
      if (depth > limits.maxDepth || limitReached) return;

      for (const [key, value] of Object.entries(current)) {
        keyCount += 1;

        if (keyCount > limits.maxKeys) {
          limitReached = true;
          return;
        }

        if (key.length > limits.maxKeyLength || value == null) {
          continue;
        }

        const path = [...parentPath, key];

        const primitiveType = getPrimitiveType(value);

        if (primitiveType) {
          addUnique(event.websiteId, event.eventName, path, primitiveType);
          continue;
        }

        // arrays are not plain objects, so they are left out of the catalog
        if (isPlainObject(value)) {
          // parent objects cannot be queried, so only their children are cataloged
          walk(value, path, depth + 1);
        }
      }
    }

    walk(properties, [], 0);
  }

  return results;
}

interface ExistingPropertyPath extends DiscoveredPath {}

const MAX_PATHS_PER_EVENT = 200;
const MAX_EVENT_NAMES_PER_WEBSITE = 100;

export type CatalogedEventName = Pick<DiscoveredPath, "websiteId" | "eventName">;

export function filterNewPropertyPaths(
  discoveredPaths: DiscoveredPath[],
  existingPaths: ExistingPropertyPath[],
  catalogedEventNames: CatalogedEventName[] = [],
  maxPaths = MAX_PATHS_PER_EVENT,
  maxEventNames = MAX_EVENT_NAMES_PER_WEBSITE
): DiscoveredPath[] {
  const existingPathSets = new Map<string, Set<string>>();
  const existingEntrySets = new Map<string, Set<string>>();

  function getGroupKey(websiteId: string, eventName: string) {
    return JSON.stringify([websiteId, eventName]);
  }

  function getPathKey(path: string[]) {
    return JSON.stringify(path);
  }

  function getEntryKey(path: string[], dataType: PathType) {
    return JSON.stringify([path, dataType]);
  }

  // Event names that already have a place in each website's catalog.
  const eventNameSets = new Map<string, Set<string>>();

  function getEventNames(websiteId: string) {
    const names = eventNameSets.get(websiteId) ?? new Set<string>();
    eventNameSets.set(websiteId, names);
    return names;
  }

  for (const { websiteId, eventName } of catalogedEventNames) {
    getEventNames(websiteId).add(eventName);
  }

  // Build sets from existing catalog entries.
  for (const entry of existingPaths) {
    const groupKey = getGroupKey(entry.websiteId, entry.eventName);

    if (!existingPathSets.has(groupKey)) {
      existingPathSets.set(groupKey, new Set());
      existingEntrySets.set(groupKey, new Set());
    }

    existingPathSets.get(groupKey)!.add(getPathKey(entry.path));
    existingEntrySets.get(groupKey)!.add(getEntryKey(entry.path, entry.dataType));
  }

  const result: DiscoveredPath[] = [];

  for (const entry of discoveredPaths) {
    const groupKey = getGroupKey(entry.websiteId, entry.eventName);

    if (!existingPathSets.has(groupKey)) {
      existingPathSets.set(groupKey, new Set());
      existingEntrySets.set(groupKey, new Set());
    }

    const paths = existingPathSets.get(groupKey)!;
    const entries = existingEntrySets.get(groupKey)!;

    const pathKey = getPathKey(entry.path);
    const entryKey = getEntryKey(entry.path, entry.dataType);

    // Already have this exact path and type.
    if (entries.has(entryKey)) continue;

    // A new event name consumes one of the website's slots.
    const eventNames = getEventNames(entry.websiteId);
    if (!eventNames.has(entry.eventName) && eventNames.size >= maxEventNames) continue;

    // A new path consumes one catalog slot.
    if (!paths.has(pathKey)) {
      if (paths.size >= maxPaths) continue;

      // Reserve the slot so another type for this path
      // can also be accepted in the same batch.
      paths.add(pathKey);
    }

    entries.add(entryKey);
    eventNames.add(entry.eventName);
    result.push(entry);
  }

  return result;
}
