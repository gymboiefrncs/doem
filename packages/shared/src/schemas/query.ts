import { z } from "zod";
import { queryDateSchema } from "./dashboard.js";

/** Add an id here, then define it in the backend's `metrics.config.ts`. */
export const METRIC_IDS = ["event_count"] as const;
export const metricIdSchema = z.enum(METRIC_IDS);

export const dimensionSchema = z.object({
  // `[]` marks the items of an array in the property catalog, which cannot be selected yet
  path: z
    .array(
      z
        .string()
        .min(1)
        .max(64)
        .refine((key) => key !== "[]", "Array items cannot be selected")
    )
    .min(1)
    .max(5),
  dataType: z.enum(["string", "number", "boolean"])
});

export const querySpecificationSchema = queryDateSchema.extend({
  eventName: z.string().trim().min(1).max(255),
  metric: metricIdSchema,
  dimensions: z.array(dimensionSchema).max(5).default([])
});

export type MetricId = z.infer<typeof metricIdSchema>;
export type Dimension = z.infer<typeof dimensionSchema>;
export type QuerySpecification = z.infer<typeof querySpecificationSchema>;

export const queryResponseSchema = z.object({
  data: z.array(
    z.object({
      dimensions: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
      value: z.number()
    })
  )
});

export type QueryResponse = z.infer<typeof queryResponseSchema>;
