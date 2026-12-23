import type { PostgresDb } from "@fastify/postgres";
import { SessionsCountRow, VisitorsCountRow } from "./dashboard.types.js";

export const dashboardRepository = (db: PostgresDb) => {
  return {
    async findWebsiteIdByDashboardTokenHash(dashboardTokenHash: string): Promise<string | null> {
      const { rows } = await db.query<{ id: string }>(
        `
          SELECT id FROM websites WHERE dashboard_token_hash = $1
        `,
        [dashboardTokenHash]
      );

      return rows[0]?.id ?? null;
    },

    async findVisitorsCountByDate(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<VisitorsCountRow>(
        `
          SELECT 
            (s.started_at AT TIME ZONE w.timezone)::date::text AS date,
            COUNT(DISTINCT s.visitor_id)::int AS visitors
          FROM sessions s
          JOIN websites w ON s.website_id = w.id
          WHERE s.website_id = $1
           AND s.started_at >= $2
           AND s.started_at < $3
          GROUP BY date
          ORDER BY date
        `,
        [websiteId, startDate, endDate]
      );

      return rows;
    },

    async findSessionsCountByDate(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<SessionsCountRow>(
        `
          SELECT 
            (s.started_at AT TIME ZONE w.timezone)::date::text AS date,
            COUNT(*)::int AS sessions
          FROM sessions s
          JOIN websites w ON s.website_id = w.id
          WHERE s.website_id = $1
           AND s.started_at >= $2
           AND s.started_at < $3
          GROUP BY date
          ORDER BY date
        `,
        [websiteId, startDate, endDate]
      );

      return rows;
    }
  };
};
