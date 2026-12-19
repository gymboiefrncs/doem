import type { PostgresDb } from "@fastify/postgres";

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
    }
  };
};
