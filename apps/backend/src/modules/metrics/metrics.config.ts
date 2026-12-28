import type { MetricId } from "@doem/shared";

interface MetricDefinition {
  label: string;
  /** Trusted SQL. Never build this from request data. */
  expression: string;
}

export const METRICS: Record<MetricId, MetricDefinition> = {
  event_count: {
    label: "Event count",
    expression: "COUNT(*)::int"
  }
};
