import { FastifyReply, FastifyRequest, RouteHandler } from "fastify";
import { dashboardService } from "./dashboard.service.js";
import {
  BusiestDaysResponse,
  DashboardTokenSchema,
  PageViewCountTopReferrerResponse,
  PageViewCountTopURLResponse,
  PropertyPathResponse,
  QueryDateSchema,
  QueryResponse,
  QuerySpecification,
  VisitorResponse
} from "@doem/shared";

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
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<VisitorResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const visitors = await service.getVisitorsByDate(websiteId, from, to);

      return reply.status(200).send(visitors);
    },

    async getSessions(
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<VisitorResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const sessions = await service.getSessionsByDate(websiteId, from, to);

      return reply.status(200).send(sessions);
    },

    async getPageViewsTopURL(
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<PageViewCountTopURLResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const pageViews = await service.getPageViewsTopURLByDate(websiteId, from, to);

      return reply.status(200).send(pageViews);
    },

    async getPageViewsTopReferrer(
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<PageViewCountTopReferrerResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const pageViews = await service.getPageViewsTopReferrerByDate(websiteId, from, to);

      return reply.status(200).send(pageViews);
    },

    async getVisitorStatus(
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<PageViewCountTopReferrerResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const visitors = await service.getVisitorStatus(websiteId, from, to);

      return reply.status(200).send(visitors);
    },

    async getBusiestDays(
      request: FastifyRequest<{ Querystring: QueryDateSchema }>,
      reply: FastifyReply
    ): Promise<BusiestDaysResponse> {
      const websiteId = request.websiteId!;
      const { from, to } = request.query;

      const busiestDay = await service.getBusiestDays(websiteId, from, to);

      return reply.status(200).send(busiestDay);
    },

    async runQuery(
      request: FastifyRequest<{ Body: QuerySpecification }>,
      reply: FastifyReply
    ): Promise<QueryResponse> {
      const websiteId = request.websiteId!;

      const result = await service.runQuery(websiteId, request.body);

      return reply.status(200).send(result);
    },

    async getPropertyPaths(
      request: FastifyRequest,
      reply: FastifyReply
    ): Promise<PropertyPathResponse> {
      const websiteId = request.websiteId!;

      const paths = await service.getPropertyPaths(websiteId);

      return reply.status(200).send(paths);
    }
  };
};
