import z from "zod";

export const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  // www.example.com and example.com are one website. Other subdomains are their own.
  .overwrite((domain) => domain.replace(/^www\./, ""))
  .min(1, "Domain is required")
  .max(255, "Domain must be at most 255 characters")
  .regex(
    /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/,
    "Domain must be a hostname like example.com"
  );

export const registerWebsiteSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(100, "Name must be at most 100 characters"),
  domain: domainSchema,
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

/** The DNS record that proves the registrant controls the domain. */
export const verificationRecordSchema = z.object({
  recordType: z.literal("TXT"),
  recordName: z.string(),
  recordValue: z.string()
});

export const registerWebsiteResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  domain: z.string(),
  timezone: z.string(),
  dashboardAccessToken: z.string(),
  recoveryKey: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  verification: verificationRecordSchema
});

export const verifyWebsiteSchema = z.object({
  dashboardToken: z.string().trim().min(1, "Invalid token").max(200, "Invalid token")
});

export const verifyWebsiteResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("verified"), websiteId: z.uuid(), domain: z.string() }),
  z.object({
    status: z.literal("pending"),
    websiteId: z.uuid(),
    domain: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
    verification: verificationRecordSchema
  })
]);

export type RegisterWebsiteInput = z.infer<typeof registerWebsiteSchema>;
export type RegisterWebsiteResponse = z.infer<typeof registerWebsiteResponseSchema>;
export type VerifyWebsiteInput = z.infer<typeof verifyWebsiteSchema>;
export type VerifyWebsiteResponse = z.infer<typeof verifyWebsiteResponseSchema>;
