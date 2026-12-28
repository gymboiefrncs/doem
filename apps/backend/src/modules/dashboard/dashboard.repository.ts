import type { PostgresDb } from "@fastify/postgres";
import {
  BusiestDaysRow,
  PageViewCountTopReferrerRow,
  PageViewCountTopURLRow,
  PropertyPathsRow,
  SessionsCountRow,
  VisitorsCountRow,
  VisitorStatusRow
} from "./dashboard.types.js";
import type { CatalogEntry } from "./query/query.validation.js";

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
        SELECT split_part(split_part(url, '#', 1), '?', 1) AS url,
                COUNT(*)::int AS page_views
        FROM events
        WHERE website_id = $1
          AND event_name = 'page_view'
          AND occurred_at >= $2
          AND occurred_at < $3
        GROUP BY 1
        ORDER BY page_views DESC
        LIMIT 10
        `,
        [websiteId, startDate, endDate]
      );

      return rows.map((row) => ({
        viewCount: row.page_views,
        page: row.url
      }));
    },

    async findPageCountTopReferrer(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<PageViewCountTopReferrerRow>(
        `
        WITH pv AS (
          SELECT
            regexp_replace(substring(e.referrer from '^https?://([^/:?#]+)'), '^www\.', '') AS host,
            regexp_replace(w.domain, '^www\.', '') AS site
          FROM events e
          JOIN websites w ON w.id = e.website_id
          WHERE e.website_id = $1
            AND e.event_name = 'page_view'
            AND e.occurred_at >= $2
            AND e.occurred_at < $3
        )
        SELECT host AS referrer, COUNT(*)::int AS page_views
        FROM pv
        WHERE host IS NULL OR host <> site
        GROUP BY host
        ORDER BY page_views DESC
        LIMIT 10
        `,
        [websiteId, startDate, endDate]
      );

      return rows.map((row) => ({
        viewCount: row.page_views,
        referrer: row.referrer
      }));
    },

    async findNewAndReturningVisitors(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<VisitorStatusRow>(
        `
          WITH active_visitors AS (
            SELECT DISTINCT v.visitor_id, v.first_seen_at
            FROM events e
            JOIN sessions s
              ON s.website_id = e.website_id AND s.session_id = e.session_id
            JOIN visitors v
              ON v.visitor_id = s.visitor_id AND v.website_id = s.website_id
            WHERE e.occurred_at >= $2
              AND e.occurred_at < $3
              AND v.website_id = $1
          )
          SELECT
            COUNT(CASE WHEN first_seen_at < $2 THEN 1 END)::int as returning_visitor,
            COUNT(CASE WHEN first_seen_at >= $2 THEN 1 END)::int as new_visitor
          FROM active_visitors
        `,
        [websiteId, startDate, endDate]
      );

      return rows.map((row) => ({
        returningVisitorCount: row.returning_visitor,
        newVisitorCount: row.new_visitor
      }));
    },

    async findBusiestDays(websiteId: string, startDate: string, endDate: string) {
      const { rows } = await db.query<BusiestDaysRow>(
        `
        SELECT
          EXTRACT(ISODOW FROM e.occurred_at AT TIME ZONE w.timezone)::int AS weekday,
          EXTRACT(HOUR FROM e.occurred_at AT TIME ZONE w.timezone)::int AS hour,
          COUNT(DISTINCT e.session_id)::int AS sessions
        FROM events e
        JOIN websites w ON w.id = e.website_id
        WHERE e.website_id = $1
          AND e.occurred_at >= $2
          AND e.occurred_at < $3
        GROUP BY 1, 2
        ORDER BY 1, 2
        `,
        [websiteId, startDate, endDate]
      );

      return rows;
    },

    async findEventPropertyPaths(websiteId: string, eventName: string) {
      const { rows } = await db.query<CatalogEntry>(
        `
          SELECT path, data_type
          FROM property_paths
          WHERE website_id = $1 AND event_name = $2
        `,
        [websiteId, eventName]
      );

      return rows;
    },

    async runQuery(sql: string, params: unknown[]) {
      const { rows } = await db.query<Record<string, unknown>>(sql, params);

      return rows;
    },

    async findPropertyPaths(websiteId: string) {
      const { rows } = await db.query<PropertyPathsRow>(
        `
          SELECT event_name, path, data_type
          FROM property_paths
          WHERE website_id = $1
        `,
        [websiteId]
      );

      return rows.map((row) => ({
        properties: {
          eventName: row.event_name,
          path: row.path,
          dataType: row.data_type
        }
      }));
    }
  };
};
