import z from "zod";

export const registerWebsiteSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(100, "Name must be at most 100 characters"),
  domain: z
    .string()
    .trim()
    .min(1, "Domain is required")
    .max(255, "Domain must be at most 255 characters")
    .regex(
      /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/,
      "Domain must be a hostname like example.com"
    ),
  timezone: z
    .string()
    .min(1, "Timezone is required")
    .refine(
      (timezone) => {
        try {
          new Intl.DateTimeFormat("en-US", {
            timeZone: timezone
          });
          return true;
        } catch (error) {
          return false;
        }
      },
      { message: "Invalid timezone" }
    )
});

export const registerWebsiteResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  domain: z.string(),
  timezone: z.string(),
  dashboardAccessToken: z.string(),
  recoveryKey: z.string(),
  createdAt: z.iso.datetime({ offset: true })
});

export type RegisterWebsiteInput = z.infer<typeof registerWebsiteSchema>;
export type RegisterWebsiteResponse = z.infer<typeof registerWebsiteResponseSchema>;
