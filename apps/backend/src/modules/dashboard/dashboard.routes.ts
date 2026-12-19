import { FastifyPluginAsync } from "fastify";
import { dashboardRepository } from "./dashboard.repository.js";
import { dashboardService } from "./dashboard.service.js";
import { dashboardController } from "./dashboard.controller.js";
import { authenticateDashboard } from "./dashboard.authenticate.js";

export const dashboardRoutes: FastifyPluginAsync = async (fastify) => {
  const repository = dashboardRepository(fastify.pg);
  const service = dashboardService(repository, fastify.config.TOKEN_SECRET);
  const controller = dashboardController(service);

  fastify.post("/access", controller.access);
  fastify.delete("/access", controller.clearAccess);

  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook("preHandler", authenticateDashboard(service));

    // Add protected routes here
  });
};
