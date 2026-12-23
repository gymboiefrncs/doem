import z from "zod";

export const dashboardTokenSchema = z.object({
  dashboardToken: z.string().trim().min(1, "Invalid token").max(200, "Invalid token")
});

export const visitorsQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true })
});

export const visitorParamsSchema = z.object({
  websiteId: z.string().trim()
});

export const visitorsResponseSchema = z.array(
  z.object({
    date: z.string().trim(),
    visitors: z.number()
  })
);

export type VisitorResponse = z.infer<typeof visitorsResponseSchema>;
export type VisitorsQuery = z.infer<typeof visitorsQuerySchema>;
export type DashboardTokenSchema = z.infer<typeof dashboardTokenSchema>;
