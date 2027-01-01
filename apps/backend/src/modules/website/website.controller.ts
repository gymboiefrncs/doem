import type { RegisterWebsiteInput, VerifyWebsiteInput } from "@doem/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { websiteService } from "./website.service.js";

type WebsiteService = ReturnType<typeof websiteService>;

export const websiteController = (service: WebsiteService) => {
  return {
    async register(request: FastifyRequest<{ Body: RegisterWebsiteInput }>, reply: FastifyReply) {
      const result = await service.register(request.body);

      return reply.status(201).send(result);
    },

    async verify(request: FastifyRequest<{ Body: VerifyWebsiteInput }>, reply: FastifyReply) {
      const result = await service.verify(request.body.dashboardToken);

      return reply.status(200).send(result);
    }
  };
};
