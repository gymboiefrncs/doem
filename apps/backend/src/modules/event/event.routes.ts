import type { FastifyPluginAsync } from "fastify";
import {
  trackEventEnvelopeSchema,
  trackEventBatchResponseSchema,
  TrackEventEnvelopeInput
} from "@doem/shared";
import { eventService } from "./event.service.js";
import { eventController } from "./event.controller.js";
import { eventRepository } from "./event.repository.js";
import { withTransaction } from "../../utils/with-transaction.js";
import { PoolClient } from "pg";
import { limitByIp, limitBySite } from "../../utils/rateLimiter.js";

export const eventRoutes: FastifyPluginAsync = async (fastify) => {
  const pgTxManager = {
    run: <T>(callback: (client: PoolClient) => Promise<T>): Promise<T> =>
      withTransaction(fastify.pg, callback)
  };

  const repository = eventRepository();
  const service = eventService(pgTxManager, repository, fastify.log);
  const controller = eventController(service);

  fastify.post<{ Body: TrackEventEnvelopeInput }>(
    "/events",
    {
      preHandler: [limitByIp, limitBySite],
      schema: {
        body: trackEventEnvelopeSchema,
        response: {
          202: trackEventBatchResponseSchema
        }
      }
    },
    controller.trackBatch
  );
};
