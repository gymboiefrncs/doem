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

export const pageViewCountResponseSchema = z.array(
  z.object({
    viewCount: z.number(),
    url: z.string().trim()
  })
);

export type PageViewCountResponse = z.infer<typeof pageViewCountResponseSchema>;
export type VisitorResponse = z.infer<typeof visitorsResponseSchema>;
export type QueryDateSchema = z.infer<typeof queryDateSchema>;
export type DashboardTokenSchema = z.infer<typeof dashboardTokenSchema>;
