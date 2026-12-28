import type { QuerySpecification } from "@doem/shared";
import { METRICS } from "../../metrics/metrics.config.js";
import { createQueryParts, toSql, type QueryParts } from "./query.parts.js";

const MAX_ROWS = 1000;

type ClauseBuilder = (parts: QueryParts, spec: QuerySpecification, websiteId: string) => void;

// every query is limited to one website, one event and one date range
const scope: ClauseBuilder = (parts, { eventName, from, to }, websiteId) => {
  parts.where.push(
    `e.website_id = ${parts.param(websiteId)}`,
    `e.event_name = ${parts.param(eventName)}`,
    `e.occurred_at >= ${parts.param(from)}`,
    `e.occurred_at < ${parts.param(to)}`
  );
};

// selected dimensions have to be grouped by, so both are added together
const dimensions: ClauseBuilder = (parts, spec) => {
  spec.dimensions.forEach(({ path, dataType }, index) => {
    const value = `e.properties #> ${parts.param(path)}::text[]`;
    // values of another type become NULL, so mixed data cannot mix groups
    parts.select.push(
      `CASE WHEN jsonb_typeof(${value}) = ${parts.param(dataType)} THEN ${value} END AS d${index}`
    );
    parts.groupBy.push(`d${index}`);
  });
};

const metric: ClauseBuilder = (parts, spec) => {
  parts.select.push(`${METRICS[spec.metric].expression} AS value`);
  parts.orderBy.push("value DESC", ...parts.groupBy);
};

// new clauses go here; `metric` stays after `dimensions` so that it can order by them
const CLAUSES: ClauseBuilder[] = [scope, dimensions, metric];

export const buildQuery = (spec: QuerySpecification, websiteId: string) => {
  const parts = createQueryParts();
  CLAUSES.forEach((clause) => clause(parts, spec, websiteId));

  return { sql: toSql(parts, MAX_ROWS), params: parts.params };
};
