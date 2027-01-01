import z from "zod";
import { domainSchema, verificationRecordSchema } from "./website.js";

const secretSchema = z.string().trim().min(1, "Invalid value").max(200, "Invalid value");

/** Replaces a lost dashboard token, using the recovery key. */
export const recoverTokenSchema = z.object({
  domain: domainSchema,
  recoveryKey: secretSchema
});

export const recoverTokenResponseSchema = z.object({
  dashboardAccessToken: z.string()
});

/** Starts a recovery by DNS, for an owner without the recovery key. */
export const startRecoverySchema = z.object({
  domain: domainSchema
});

export const startRecoveryResponseSchema = z.object({
  requestSecret: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  verification: verificationRecordSchema
});

export const verifyRecoverySchema = z.object({
  requestSecret: secretSchema
});

export const verifyRecoveryResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("recovered"),
    websiteId: z.uuid(),
    domain: z.string(),
    dashboardAccessToken: z.string(),
    recoveryKey: z.string()
  }),
  z.object({
    status: z.literal("pending"),
    domain: z.string(),
    recordName: z.string(),
    expiresAt: z.iso.datetime({ offset: true })
  })
]);

export type RecoverTokenInput = z.infer<typeof recoverTokenSchema>;
export type RecoverTokenResponse = z.infer<typeof recoverTokenResponseSchema>;
export type StartRecoveryInput = z.infer<typeof startRecoverySchema>;
export type StartRecoveryResponse = z.infer<typeof startRecoveryResponseSchema>;
export type VerifyRecoveryInput = z.infer<typeof verifyRecoverySchema>;
export type VerifyRecoveryResponse = z.infer<typeof verifyRecoveryResponseSchema>;
