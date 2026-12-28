import type { QueryResponse, QuerySpecification } from "@doem/shared";
import { buildQuery } from "./query/query.builder.js";
import { assertDimensionsExist } from "./query/query.validation.js";
import { UnauthorizedError } from "../../errors/domain.errors.js";
import { hashSecret } from "../../utils/crypto.js";
import { dashboardRepository } from "./dashboard.repository.js";

type DashboardRepository = ReturnType<typeof dashboardRepository>;

export const dashboardService = (repo: DashboardRepository, tokenSecret: string) => {
  return {
    async authenticate(dashboardToken: string) {
      const dashboardTokenHash = hashSecret(dashboardToken, tokenSecret);
      const websiteId = await repo.findWebsiteIdByDashboardTokenHash(dashboardTokenHash);

      if (!websiteId) throw new UnauthorizedError("You are not authorized to access this resource");

      return websiteId;
    },

    async getVisitorsByDate(websiteId: string, startDate: string, endDate: string) {
      return repo.findVisitorsCountByDate(websiteId, startDate, endDate);
    },

    async getSessionsByDate(websiteId: string, startDate: string, endDate: string) {
      return repo.findSessionsCountByDate(websiteId, startDate, endDate);
    },

    async getPageViewsTopURLByDate(websiteId: string, startDate: string, endDate: string) {
      return repo.findPageCountTopURL(websiteId, startDate, endDate);
    },

    async getPageViewsTopReferrerByDate(websiteId: string, startDate: string, endDate: string) {
      return repo.findPageCountTopReferrer(websiteId, startDate, endDate);
    },

    async getVisitorStatus(websiteId: string, startDate: string, endDate: string) {
      return repo.findNewAndReturningVisitors(websiteId, startDate, endDate);
    },

    async getBusiestDays(websiteId: string, startDate: string, endDate: string) {
      return repo.findBusiestDays(websiteId, startDate, endDate);
    },

    async runQuery(websiteId: string, spec: QuerySpecification): Promise<QueryResponse> {
      if (spec.dimensions.length > 0) {
        const catalog = await repo.findEventPropertyPaths(websiteId, spec.eventName);
        assertDimensionsExist(spec.dimensions, catalog);
      }

      const { sql, params } = buildQuery(spec, websiteId);
      const rows = await repo.runQuery(sql, params);

      return {
        data: rows.map((row) => ({
          dimensions: spec.dimensions.map(
            (_, index) => row[`d${index}`] as string | number | boolean | null
          ),
          value: row.value as number
        }))
      };
    },

    async getPropertyPaths(websiteId: string) {
      return repo.findPropertyPaths(websiteId);
    }
  };
};
