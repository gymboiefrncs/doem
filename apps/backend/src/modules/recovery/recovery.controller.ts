import type { RecoverTokenInput, StartRecoveryInput, VerifyRecoveryInput } from "@doem/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { recoveryService } from "./recovery.service.js";

type RecoveryService = ReturnType<typeof recoveryService>;

export const recoveryController = (service: RecoveryService) => {
  return {
    async recoverToken(request: FastifyRequest<{ Body: RecoverTokenInput }>, reply: FastifyReply) {
      return reply.status(200).send(await service.recoverToken(request.body));
    },

    async start(request: FastifyRequest<{ Body: StartRecoveryInput }>, reply: FastifyReply) {
      return reply.status(201).send(await service.start(request.body.domain));
    },

    async verify(request: FastifyRequest<{ Body: VerifyRecoveryInput }>, reply: FastifyReply) {
      return reply.status(200).send(await service.verify(request.body.requestSecret));
    }
  };
};
