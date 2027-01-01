import { Resolver } from "node:dns/promises";
import { ServiceUnavailableError } from "../../errors/domain.errors.js";

/** Returns the values of the TXT records at a name, or an empty list if there are none. */
export type TxtLookup = (name: string) => Promise<string[]>;

// well under handlerTimeout, however many DNS servers are configured
const LOOKUP_DEADLINE_MS = 5000;

export const lookupTxt: TxtLookup = async (name) => {
  const resolver = new Resolver({ timeout: 2000, tries: 2 });
  const deadline = setTimeout(() => resolver.cancel(), LOOKUP_DEADLINE_MS);

  try {
    const records = await resolver.resolveTxt(name);
    // a long value arrives split into several strings
    return records.map((chunks) => chunks.join(""));
  } catch (error) {
    const { code } = error as { code?: string };

    // the name or the record does not exist (yet)
    if (code === "ENOTFOUND" || code === "ENODATA") return [];

    throw new ServiceUnavailableError("Could not look up the DNS record. Try again later.");
  } finally {
    clearTimeout(deadline);
  }
};
