import { readStored, storageKey, writeStored } from "./local-storage";

const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

export interface SessionData {
  sessionId: string;
  lastActivity: number;
}

const isSessionData = (value: unknown): value is SessionData => {
  return (
    typeof value === "object" &&
    value !== null &&
    "sessionId" in value &&
    "lastActivity" in value &&
    typeof value.sessionId === "string" &&
    typeof value.lastActivity === "number"
  );
};

const readSession = (key: string): SessionData | null => {
  const storedSession = readStored(key);
  if (!storedSession) return null;

  try {
    const parsed: unknown = JSON.parse(storedSession);
    if (!isSessionData(parsed)) return null;

    return { sessionId: parsed.sessionId, lastActivity: parsed.lastActivity };
  } catch {
    return null;
  }
};

/** Returns the current session, starting a new one after 30 minutes of inactivity. */
export const getOrCreateSession = (websiteId: string): SessionData => {
  const key = storageKey("session", websiteId);

  const existingSession = readSession(key);

  const isExpired =
    !existingSession || Date.now() - existingSession.lastActivity > SESSION_TIMEOUT_MS;

  const session: SessionData = {
    sessionId: isExpired ? crypto.randomUUID() : existingSession.sessionId,
    lastActivity: Date.now()
  };

  writeStored(key, JSON.stringify(session));

  return session;
};
