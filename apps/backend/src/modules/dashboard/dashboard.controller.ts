import { FastifyReply, FastifyRequest, RouteHandler } from "fastify";
import { dashboardService } from "./dashboard.service.js";
import { DashboardTokenSchema } from "@doem/shared";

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
    }
  };
};
