import { FastifyReply, FastifyRequest } from "fastify";
import { dashboardService } from "./dashboard.service.js";
import { UnauthorizedError } from "../../errors/domain.errors.js";

type DashboardService = ReturnType<typeof dashboardService>;

export const authenticateDashboard = (service: DashboardService) => {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies.dashboard_token;
    if (!token) throw new UnauthorizedError("You are not allowed to access this resource");

    request.websiteId = await service.authenticate(token);
  };
};
