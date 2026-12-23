import type { PostgresDb } from "@fastify/postgres";
import {
  PageViewCountTopReferrerRow,
  PageViewCountTopURLRow,
  SessionsCountRow,
  VisitorsCountRow
} from "./dashboard.types.js";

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
    },

    async findPageCountTopURL(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<PageViewCountTopURLRow>(
        `
          SELECT
            COUNT(*)::int AS page_views,
            url
          FROM events
          WHERE website_id = $1
            AND occurred_at >= $2
            AND occurred_at < $3
          GROUP BY url
          ORDER BY page_views DESC
        `,
        [websiteId, startDate, endDate]
      );

      return rows;
    },

    async findPageCountTopReferrer(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<PageViewCountTopReferrerRow>(
        `
          SELECT
            COUNT(*)::int AS page_views,
            referrer
          FROM events
          WHERE website_id = $1
            AND occurred_at >= $2
            AND occurred_at < $3
            AND referrer IS NOT NULL
          GROUP BY referrer
          ORDER BY page_views DESC
        `,
        [websiteId, startDate, endDate]
      );

      return rows;
    }
  };
};
