import type { Dimension } from "@doem/shared";
import { InvalidQueryError } from "../../../errors/domain.errors.js";

export interface CatalogEntry {
  path: string[];
  data_type: string;
}

// serialized rather than joined with dots, because a key may itself contain a dot
const toKey = (path: string[], dataType: string) => JSON.stringify([path, dataType]);

export const assertDimensionsExist = (dimensions: Dimension[], catalog: CatalogEntry[]) => {
  const known = new Set(catalog.map((entry) => toKey(entry.path, entry.data_type)));
  const unknown = dimensions.find(({ path, dataType }) => !known.has(toKey(path, dataType)));

  if (unknown) {
    throw new InvalidQueryError(
      `Unknown ${unknown.dataType} property: ${JSON.stringify(unknown.path)}`
    );
  }
};
