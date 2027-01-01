import type { FastifyPluginAsync } from "fastify";
import { websiteController } from "./website.controller.js";
import {
  RegisterWebsiteInput,
  registerWebsiteResponseSchema,
  registerWebsiteSchema,
  VerifyWebsiteInput,
  verifyWebsiteResponseSchema,
  verifyWebsiteSchema
} from "@doem/shared";
import { websiteRepository } from "./website.repository.js";
import { websiteService } from "./website.service.js";
import { limitRegistration, limitVerification } from "../../utils/rateLimiter.js";
import { lookupTxt } from "./website.dns.js";

export const websiteRoutes: FastifyPluginAsync = async (fastify) => {
  const repository = websiteRepository(fastify.pg);
  const service = websiteService(repository, fastify.config.TOKEN_SECRET, lookupTxt);
  const controller = websiteController(service);

  fastify.post<{ Body: RegisterWebsiteInput }>(
    "/websites",
    {
      preHandler: [limitRegistration],
      schema: {
        body: registerWebsiteSchema,
        response: {
          201: registerWebsiteResponseSchema
        }
      }
    },
    controller.register
  );

  fastify.post<{ Body: VerifyWebsiteInput }>(
    "/websites/verify",
    {
      preHandler: [limitVerification],
      schema: {
        body: verifyWebsiteSchema,
        response: {
          200: verifyWebsiteResponseSchema
        }
      }
    },
    controller.verify
  );
};
