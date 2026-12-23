import { FastifyReply, FastifyRequest, RouteHandler } from "fastify";
import { dashboardService } from "./dashboard.service.js";
import {
  DashboardTokenSchema,
  PageViewCountResponse,
  QueryDateSchema,
  VisitorResponse
} from "@doem/shared";
import { resourceUsage } from "node:process";
import { PageViewCount } from "./dashboard.types.js";

type DashboardService = ReturnType<typeof dashboardService>;

export const dashboardController = (service: DashboardService) => {
  return {
    async access(request: FastifyRequest<{ Body: DashboardTokenSchema }>, reply: FastifyReply) {
      const { dashboardToken } = request.body;

      await service.authenticate(dashboardToken);

      return reply
        .setCookie("dashboard_token", dashboardToken, {
          httpOnly: true,
          secure: false,
          sameSite: "lax",
          path: "/api/v1/dashboard",
          maxAge: 60 * 60 * 24 * 7
        })
        .code(204)
        .send();
    },
    async clearAccess(_: unknown, reply: FastifyReply) {
      return reply.clearCookie("dashboard_token", { path: "/api/v1/dashboard" }).code(204).send();
    },

    async getVisitors(
      request: FastifyRequest<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<VisitorResponse> {
      const { websiteId } = request.params;
      const { from, to } = request.query;

      const visitors = await service.getVisitorsByDate(websiteId, from, to);

      return reply.status(200).send(visitors);
    },

    async getSessions(
      request: FastifyRequest<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<VisitorResponse> {
      const { websiteId } = request.params;
      const { from, to } = request.query;

      const sessions = await service.getSessionsByDate(websiteId, from, to);

      return reply.status(200).send(sessions);
    },

    async getPageViews(
      request: FastifyRequest<{ Params: { websiteId: string }; Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<PageViewCountResponse> {
      const { websiteId } = request.params;
      const { from, to } = request.query;

      const pageViews = await service.getPageViewsByDate(websiteId, from, to);

      return reply.status(200).send(pageViews);
    }
  };
};
