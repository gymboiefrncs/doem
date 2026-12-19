import { FastifyReply, FastifyRequest } from "fastify";
import { dashboardService } from "./dashboard.service.js";
import { UnauthorizedError } from "../../errors/domain.errors.js";

type DashboardService = ReturnType<typeof dashboardService>;

export const authenticateDashboard = (service: DashboardService) => {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies.dashboard_token;
    if (!token) {
      return reply.code(401).send({ message: "You are not allowed to access this resource" });
    }
    const websiteId = await service.authenticate(token);

    request.websiteId = websiteId;
  };
};
