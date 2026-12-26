import { FastifyPluginAsync } from "fastify";
import { dashboardRepository } from "./dashboard.repository.js";
import { dashboardService } from "./dashboard.service.js";
import { dashboardController } from "./dashboard.controller.js";
import { authenticateDashboard } from "./dashboard.authenticate.js";
import {
  DashboardTokenSchema,
  dashboardTokenSchema,
  QueryDateSchema,
  queryDateSchema,
  websiteIdParamsSchema
} from "@doem/shared";
import { limitDashboardAccess } from "../../utils/rateLimiter.js";

export const dashboardRoutes: FastifyPluginAsync = async (fastify) => {
  const repository = dashboardRepository(fastify.pg);
  const service = dashboardService(repository, fastify.config.TOKEN_SECRET);
  const controller = dashboardController(service);

  fastify.post<{ Body: DashboardTokenSchema }>(
    "/access",
    {
      preHandler: [limitDashboardAccess],
      schema: {
        body: dashboardTokenSchema
      }
    },
    controller.access
  );
  fastify.delete("/access", controller.clearAccess);

  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook("preHandler", authenticateDashboard(service));

    // Add protected routes here
    fastify.get<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>(
      "/websites/:websiteId/visitors",
      {
        schema: {
          params: websiteIdParamsSchema,
          querystring: queryDateSchema
        }
      },
      controller.getVisitors
    );

    fastify.get<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>(
      "/websites/:websiteId/sessions",
      {
        schema: {
          params: websiteIdParamsSchema,
          querystring: queryDateSchema
        }
      },
      controller.getSessions
    );

    fastify.get<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>(
      "/websites/:websiteId/pageViews",
      {
        schema: {
          params: websiteIdParamsSchema,
          querystring: queryDateSchema
        }
      },
      controller.getPageViewsTopURL
    );

    fastify.get<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>(
      "/websites/:websiteId/visitorStatus",
      {
        schema: {
          params: websiteIdParamsSchema,
          querystring: queryDateSchema
        }
      },
      controller.getVisitorStatus
    );

    fastify.get<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>(
      "/websites/:websiteId/busiestDays",
      {
        schema: {
          params: websiteIdParamsSchema,
          querystring: queryDateSchema
        }
      },
      controller.getBusiestDays
    );
  });
};
