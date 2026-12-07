import { readStored, storageKey, writeStored } from "./local-storage";

export const getVisitorId = (websiteId: string): string => {
  const key = storageKey("visitor", websiteId);

  const existingVisitorId = readStored(key);
  if (existingVisitorId) return existingVisitorId;

  const visitorId = crypto.randomUUID();
  writeStored(key, visitorId);

  return visitorId;
};
