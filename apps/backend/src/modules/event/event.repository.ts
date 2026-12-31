import type { TrackEventInput } from "@doem/shared";
import type { PoolClient } from "pg";
import { CatalogedEventName, DiscoveredPath, PathType } from "./event.helper.js";

/** The earliest and latest event times in a batch. */
interface ActivityRange {
  firstAt: number;
  lastAt: number;
}

export type VisitorRow = Pick<TrackEventInput, "websiteId" | "visitorId"> & ActivityRange;
export type SessionRow = Pick<TrackEventInput, "websiteId" | "sessionId" | "visitorId"> &
  ActivityRange;
interface PropertyPathRow {
  website_id: string;
  event_name: string;
  path: string[];
  data_type: PathType;
}

export const eventKey = (websiteId: string, id: string) => `${websiteId}:${id}`;

export const eventRepository = () => {
  return {
    async findExistingWebsites(client: PoolClient, websiteIds: string[]): Promise<Set<string>> {
      const { rows } = await client.query<{ id: string }>(
        `
          SELECT id
          FROM websites
          WHERE id = ANY($1::uuid[])
        `,
        [websiteIds]
      );

      return new Set(rows.map((row) => row.id));
    },

    async upsertVisitors(client: PoolClient, rows: VisitorRow[]): Promise<void> {
      if (rows.length === 0) return;

      await client.query(
        `
          INSERT INTO visitors (website_id, visitor_id, first_seen_at, last_seen_at)
          SELECT website_id, visitor_id, first_at, last_at
          FROM UNNEST($1::uuid[], $2::uuid[], $3::timestamptz[], $4::timestamptz[])
            AS t(website_id, visitor_id, first_at, last_at)
          ORDER BY website_id, visitor_id
          ON CONFLICT (website_id, visitor_id)
          DO UPDATE SET
            first_seen_at = LEAST(visitors.first_seen_at, EXCLUDED.first_seen_at),
            last_seen_at = GREATEST(visitors.last_seen_at, EXCLUDED.last_seen_at)
        `,
        [
          rows.map((row) => row.websiteId),
          rows.map((row) => row.visitorId),
          rows.map((row) => new Date(row.firstAt).toISOString()),
          rows.map((row) => new Date(row.lastAt).toISOString())
        ]
      );
    },

    async upsertSessions(client: PoolClient, rows: SessionRow[]): Promise<Set<string>> {
      if (rows.length === 0) return new Set();

      const { rows: insertedSessions } = await client.query<{
        website_id: string;
        session_id: string;
      }>(
        `
          INSERT INTO sessions (website_id, session_id, visitor_id, started_at, last_activity_at)
          SELECT website_id, session_id, visitor_id, first_at, last_at
          FROM UNNEST(
            $1::uuid[],
            $2::uuid[],
            $3::uuid[],
            $4::timestamptz[],
            $5::timestamptz[]
          ) AS t(website_id, session_id, visitor_id, first_at, last_at)
          ORDER BY website_id, session_id
          ON CONFLICT (website_id, session_id)
          DO UPDATE SET
            started_at = LEAST(sessions.started_at, EXCLUDED.started_at),
            last_activity_at = GREATEST(sessions.last_activity_at, EXCLUDED.last_activity_at)
          WHERE sessions.visitor_id = EXCLUDED.visitor_id
          RETURNING website_id, session_id
        `,
        [
          rows.map((row) => row.websiteId),
          rows.map((row) => row.sessionId),
          rows.map((row) => row.visitorId),
          rows.map((row) => new Date(row.firstAt).toISOString()),
          rows.map((row) => new Date(row.lastAt).toISOString())
        ]
      );

      return new Set(insertedSessions.map((row) => eventKey(row.website_id, row.session_id)));
    },

    async insertEvents(client: PoolClient, events: TrackEventInput[]): Promise<Set<string>> {
      if (events.length === 0) return new Set();

      const { rows: insertedEvents } = await client.query<{
        website_id: string;
        event_id: string;
      }>(
        `
          INSERT INTO events (
            website_id,
            session_id,
            event_id,
            event_name,
            properties,
            url,
            title,
            referrer,
            occurred_at
          )
          SELECT
            website_id,
            session_id,
            event_id,
            event_name,
            properties::jsonb,
            url,
            title,
            referrer,
            occurred_at
          FROM UNNEST(
            $1::uuid[],
            $2::uuid[],
            $3::uuid[],
            $4::text[],
            $5::text[],
            $6::text[],
            $7::text[],
            $8::text[],
            $9::timestamptz[]
          ) AS t(
            website_id,
            session_id,
            event_id,
            event_name,
            properties,
            url,
            title,
            referrer,
            occurred_at
          )
          ON CONFLICT (website_id, event_id) DO NOTHING
          RETURNING website_id, event_id
        `,
        [
          events.map((event) => event.websiteId),
          events.map((event) => event.sessionId),
          events.map((event) => event.eventId),
          events.map((event) => event.eventName),
          events.map((event) => JSON.stringify(event.properties ?? {})),
          events.map((event) => event.url),
          events.map((event) => event.title ?? null),
          events.map((event) => event.referrer ?? null),
          events.map((event) => new Date(event.timestamp).toISOString())
        ]
      );

      return new Set(insertedEvents.map((row) => eventKey(row.website_id, row.event_id)));
    },

    /**
     * Makes catalog updates for the same website wait for each other until commit, so that the
     * limits hold. NO KEY UPDATE does not block the foreign key checks of ingestion.
     * Ordering by id keeps batches that share websites from deadlocking.
     */
    async lockWebsites(client: PoolClient, websiteIds: string[]): Promise<void> {
      await client.query(
        `
          SELECT id
          FROM websites
          WHERE id = ANY($1::uuid[])
          ORDER BY id
          FOR NO KEY UPDATE
        `,
        [websiteIds]
      );
    },

    async findPropertyPaths(
      client: PoolClient,
      discoveredPaths: DiscoveredPath[]
    ): Promise<DiscoveredPath[]> {
      if (discoveredPaths.length === 0) return [];

      const websiteIds = discoveredPaths.map(({ websiteId }) => websiteId);
      const eventNames = discoveredPaths.map(({ eventName }) => eventName);

      const { rows } = await client.query<PropertyPathRow>(
        `
      SELECT
        website_id,
        event_name,
        path,
        data_type
      FROM property_paths
      WHERE EXISTS (
        SELECT 1
        FROM UNNEST($1::uuid[], $2::varchar[]) AS requested(website_id, event_name)
        WHERE requested.website_id = property_paths.website_id
          AND requested.event_name = property_paths.event_name
      );
    `,
        [websiteIds, eventNames]
      );

      return rows.map((row) => ({
        websiteId: row.website_id,
        eventName: row.event_name,
        path: row.path,
        dataType: row.data_type
      }));
    },

    async findCatalogedEventNames(
      client: PoolClient,
      websiteIds: string[]
    ): Promise<CatalogedEventName[]> {
      if (websiteIds.length === 0) return [];

      const { rows } = await client.query<Pick<PropertyPathRow, "website_id" | "event_name">>(
        `
          SELECT DISTINCT website_id, event_name
          FROM property_paths
          WHERE website_id = ANY($1::uuid[])
        `,
        [websiteIds]
      );

      return rows.map((row) => ({ websiteId: row.website_id, eventName: row.event_name }));
    },

    async insertPropertyPaths(client: PoolClient, paths: DiscoveredPath[]): Promise<void> {
      if (paths.length === 0) return;

      const values: unknown[] = [];

      const placeholders = paths.map((entry, index) => {
        const offset = index * 4;

        values.push(entry.websiteId, entry.eventName, entry.path, entry.dataType);

        return `(
          $${offset + 1}::uuid,
          $${offset + 2}::varchar(255),
          $${offset + 3}::text[],
          $${offset + 4}::text
        )`;
      });

      await client.query(
        `
          INSERT INTO property_paths (
            website_id,
            event_name,
            path,
            data_type
          )
          VALUES ${placeholders.join(", ")}
          ON CONFLICT (website_id, event_name, path, data_type)
          DO NOTHING;
        `,
        values
      );
    }
  };
};
