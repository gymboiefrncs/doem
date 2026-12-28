import { FastifyReply, FastifyRequest } from "fastify";
import { METRICS } from "./metrics.config.js";

export const metricsController = () => {
  return {
    async getMetrics(_: FastifyRequest, reply: FastifyReply) {
      const data = Object.entries(METRICS).map(([id, metric]) => ({ id, label: metric.label }));

      return reply.status(200).send({ data });
    }
  };
};
