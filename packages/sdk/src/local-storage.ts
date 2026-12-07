/**
 * Thin wrapper around localStorage for the ids the SDK keeps between page loads.
 *
 * localStorage can throw (blocked site data, some private modes). When it does, values live
 * in memory instead, so tracking keeps working for the lifetime of the page.
 */

const memoryFallback = new Map<string, string>();

/** Key under which a per-website value is stored, e.g. `doem:session:<websiteId>`. */
export const storageKey = (kind: "session" | "visitor", websiteId: string): string =>
  `doem:${kind}:${websiteId}`;

export const readStored = (key: string): string | null => {
  try {
    return localStorage.getItem(key) ?? memoryFallback.get(key) ?? null;
  } catch {
    return memoryFallback.get(key) ?? null;
  }
};

export const writeStored = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    memoryFallback.set(key, value);
  }
};
