import type { TrackEventInput } from "@doem/shared";
import { randomUUID } from "node:crypto";

const defaults = { name: "My Website", domain: "example.com", timezone: "UTC" };

/** A valid event with fresh ids. Pass `websiteId` for an event that belongs to a real website. */
export const buildTrackEventInput = (
  overrides: Partial<TrackEventInput> = {}
): TrackEventInput => ({
  eventId: randomUUID(),
  websiteId: randomUUID(),
  visitorId: randomUUID(),
  sessionId: randomUUID(),
  eventName: "page_view",
  properties: { plan: "free" },
  url: "https://example.com/pricing",
  title: "Pricing",
  referrer: "https://google.com",
  timestamp: Date.now(),
  ...overrides
});

export const buildWebsiteInput = (overrides: Partial<typeof defaults> = {}) => ({
  ...defaults,
  ...overrides
});

/** A copy of `value` without the given keys, for building requests that miss a field. */
export const omit = <T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> => {
  const copy: Partial<T> = { ...value };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
};
