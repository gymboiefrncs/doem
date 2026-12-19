import z from "zod";

export const dashboardTokenSchema = z.object({
  dashboardToken: z.string().trim()
});

export type DashboardTokenSchema = z.infer<typeof dashboardTokenSchema>;
