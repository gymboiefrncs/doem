import { FastifyPluginAsync } from "fastify";
import { metricsController } from "./metrics.controller.js";

export const metricsRoutes: FastifyPluginAsync = async (fastify) => {
  const controller = metricsController();

  fastify.get("/metrics", controller.getMetrics);
};
