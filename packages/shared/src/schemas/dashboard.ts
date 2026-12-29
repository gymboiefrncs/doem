import z from "zod";

export const dashboardTokenSchema = z.object({
  dashboardToken: z.string().trim().min(1, "Invalid token").max(200, "Invalid token")
});

export const queryDateSchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true })
});

export const websiteIdParamsSchema = z.object({
  websiteId: z.string().trim()
});

export const visitorsResponseSchema = z.array(
  z.object({
    date: z.string().trim(),
    visitors: z.number()
  })
);

export const sessionsResponseSchema = z.array(
  z.object({
    date: z.string().trim(),
    sessions: z.number()
  })
);

export const pageViewCountTopURLResponseSchema = z.array(
  z.object({
    viewCount: z.number(),
    page: z.string().trim()
  })
);

export const pageViewCountTopReferrerResponseSchema = z.array(
  z.object({
    viewCount: z.number(),
    referrer: z.string().nullable()
  })
);

export const busiestDaysResponse = z.array(
  z.object({
    weekday: z.number(),
    hour: z.number(),
    sessions: z.number()
  })
);

export const visitorStatusSchema = z.object({
  returningVisitorCount: z.number(),
  newVisitorCount: z.number()
});

export const propertyPathResponseSchema = z.array(
  z.object({
    properties: z.object({
      eventName: z.string(),
      path: z.array(z.string()),
      dataType: z.string()
    })
  })
);

export type VisitorStatus = z.infer<typeof visitorStatusSchema>;
export type PageViewCountTopReferrerResponse = z.infer<
  typeof pageViewCountTopReferrerResponseSchema
>;
export type PropertyPathResponse = z.infer<typeof propertyPathResponseSchema>;
export type BusiestDaysResponse = z.infer<typeof busiestDaysResponse>;
export type PageViewCountTopURLResponse = z.infer<typeof pageViewCountTopURLResponseSchema>;
export type VisitorResponse = z.infer<typeof visitorsResponseSchema>;
export type QueryDateSchema = z.infer<typeof queryDateSchema>;
export type DashboardTokenSchema = z.infer<typeof dashboardTokenSchema>;
