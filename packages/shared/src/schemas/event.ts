import { z } from "zod";
import { rejectionCodeList } from "../rejection.js";

// lower case, as the database returns them, so that ids can be compared as text
const idSchema = z.uuid().toLowerCase();

export const trackEventSchema = z.object({
  eventId: idSchema,
  websiteId: idSchema,
  visitorId: idSchema,
  sessionId: idSchema,
  eventName: z
    .string()
    .trim()
    .min(1, "Event name is required")
    .max(255, "Event name must be at most 255 characters"),
  properties: z.record(z.string(), z.unknown()).optional(),
  url: z.url({ protocol: /^https?$/ }).max(2048),
  title: z.string().trim().max(512).optional(),
  referrer: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .optional(),
  timestamp: z
    .number()
    .int()
    .positive()
    .superRefine((timestamp, ctx) => {
      const now = Date.now();

      if (timestamp > now + 5 * 60 * 1000) {
        ctx.addIssue({
          code: "custom",
          message: "Timestamp cannot be more than 5 minutes in the future"
        });
      }

      if (timestamp < now - 48 * 60 * 60 * 1000) {
        ctx.addIssue({
          code: "custom",
          message: "Timestamp cannot be more than 48 hours in the past"
        });
      }
    })
});

export const trackEventBatchSchema = z.object({
  events: z.array(trackEventSchema).min(1, "At least one event is required").max(10)
});

/**
 * What the HTTP route validates. Only the batch envelope and each event's `eventId`
 * are checked here, so one malformed event cannot fail the whole batch with a 400.
 * `eventId` is required because results are keyed by it. Each event is then validated
 * against `trackEventSchema` individually and rejected with `INVALID_EVENT`.
 */
export const trackEventEnvelopeSchema = z.object({
  events: z
    .array(z.looseObject({ eventId: z.uuid() }))
    .min(1, "At least one event is required")
    .max(10, "At most 10 events are allowed")
});

export const trackEventBatchResponseSchema = z.object({
  received: z.number().int().positive(),
  accepted: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  result: z.array(
    z.discriminatedUnion("status", [
      z.object({
        eventId: z.uuid(),
        status: z.literal("accepted")
      }),
      z.object({
        eventId: z.uuid(),
        status: z.literal("rejected"),
        code: z.enum(rejectionCodeList),
        retryable: z.boolean(),
        reason: z.string().trim()
      })
    ])
  )
});

export const trackEventResponseSchema = z.object({
  accepted: z.literal(true),
  duplicate: z.boolean()
});

export type TrackEventResponse = z.infer<typeof trackEventResponseSchema>;
export type TrackEventInput = z.infer<typeof trackEventSchema>;
export type TrackEventBatchInput = z.infer<typeof trackEventBatchSchema>;
export type TrackEventEnvelopeInput = z.infer<typeof trackEventEnvelopeSchema>;
export type TrackEventBatchResponse = z.infer<typeof trackEventBatchResponseSchema>;
