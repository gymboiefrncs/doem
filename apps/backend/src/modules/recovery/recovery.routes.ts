import type { FastifyPluginAsync } from "fastify";
import {
  RecoverTokenInput,
  recoverTokenResponseSchema,
  recoverTokenSchema,
  StartRecoveryInput,
  startRecoveryResponseSchema,
  startRecoverySchema,
  VerifyRecoveryInput,
  verifyRecoveryResponseSchema,
  verifyRecoverySchema
} from "@doem/shared";
import {
  limitRecoveryStart,
  limitRecoveryVerification,
  limitTokenRecovery
} from "../../utils/rateLimiter.js";
import { lookupTxt } from "../website/website.dns.js";
import { recoveryController } from "./recovery.controller.js";
import { recoveryRepository } from "./recovery.repository.js";
import { recoveryService } from "./recovery.service.js";

export const recoveryRoutes: FastifyPluginAsync = async (fastify) => {
  const repository = recoveryRepository(fastify.pg);
  const service = recoveryService(repository, fastify.config.TOKEN_SECRET, lookupTxt);
  const controller = recoveryController(service);

  fastify.post<{ Body: RecoverTokenInput }>(
    "/websites/recovery/token",
    {
      preHandler: [limitTokenRecovery],
      schema: {
        body: recoverTokenSchema,
        response: { 200: recoverTokenResponseSchema }
      }
    },
    controller.recoverToken
  );

  fastify.post<{ Body: StartRecoveryInput }>(
    "/websites/recovery",
    {
      preHandler: [limitRecoveryStart],
      schema: {
        body: startRecoverySchema,
        response: { 201: startRecoveryResponseSchema }
      }
    },
    controller.start
  );

  fastify.post<{ Body: VerifyRecoveryInput }>(
    "/websites/recovery/verify",
    {
      preHandler: [limitRecoveryVerification],
      schema: {
        body: verifyRecoverySchema,
        response: { 200: verifyRecoveryResponseSchema }
      }
    },
    controller.verify
  );
};
