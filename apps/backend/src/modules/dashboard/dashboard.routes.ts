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
  QuerySpecification,
  querySpecificationSchema,
  websiteIdParamsSchema
} from "@doem/shared";
import {
  limitDashboardAccess,
  limitDashboardQuery,
  limitDashboardReads
} from "../../utils/rateLimiter.js";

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

  const authenticate = authenticateDashboard(service);

  // In both groups the limiter is added before authentication, so bad tokens count too
  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook("preHandler", limitDashboardReads);
    protectedRoutes.addHook("preHandler", authenticate);

    // Add protected routes here
    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/visitors",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getVisitors
    );

    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/sessions",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getSessions
    );

    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/referrer",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getPageViewsTopReferrer
    );

    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/pageViews",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getPageViewsTopURL
    );

    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/visitorStatus",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getVisitorStatus
    );

    protectedRoutes.get<{ Querystring: QueryDateSchema }>(
      "/websites/busiestDays",
      {
        schema: {
          querystring: queryDateSchema
        }
      },
      controller.getBusiestDays
    );

    protectedRoutes.get("/websites/paths", controller.getPropertyPaths);
  });

  fastify.register(async (protectedRoutes) => {
    protectedRoutes.addHook("preHandler", limitDashboardQuery);
    protectedRoutes.addHook("preHandler", authenticate);

    protectedRoutes.post<{ Body: QuerySpecification }>(
      "/websites/query",
      {
        schema: {
          body: querySpecificationSchema
        }
      },
      controller.runQuery
    );
  });
};
