import z from "zod";

export const dashboardTokenSchema = z.object({
  dashboardToken: z.string().trim().min(1, "Invalid token").max(200, "Invalid token")
});

export type DashboardTokenSchema = z.infer<typeof dashboardTokenSchema>;
