import { getAllBatches } from "./batches";
import { getUnbatchedEvents } from "./events";

/** The soonest retry time among events and batches that are still waiting, or null if none are. */
export const getEarliestRetryAt = async (db: IDBDatabase): Promise<number | null> => {
  const now = Date.now();
  const [unbatched, batches] = await Promise.all([getUnbatchedEvents(db), getAllBatches(db)]);

  let earliest: number | null = null;

  for (const { nextAttemptAt } of [...unbatched, ...batches]) {
    const retryAt = nextAttemptAt ?? 0;
    if (retryAt > now && (earliest === null || retryAt < earliest)) {
      earliest = retryAt;
    }
  }

  return earliest;
};
