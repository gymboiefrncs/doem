import type { PostgresDb } from "@fastify/postgres";
import { withTransaction } from "../../utils/with-transaction.js";
import type {
  PendingRegistration,
  PendingRegistrationDatabaseRow,
  PendingRegistrationInput,
  VerifiedWebsite
} from "./website.types.js";

const PENDING_LIFETIME_HOURS = 48;

const PENDING_COLUMNS = "id, name, domain, timezone, verification_token, created_at, expires_at";

const toPendingRegistration = (row: PendingRegistrationDatabaseRow): PendingRegistration => ({
  id: row.id,
  name: row.name,
  domain: row.domain,
  timezone: row.timezone,
  verificationToken: row.verification_token,
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at.toISOString()
});

export const websiteRepository = (db: PostgresDb) => {
  return {
    async isDomainRegistered(domain: string): Promise<boolean> {
      const { rowCount } = await db.query("SELECT 1 FROM websites WHERE domain = $1", [domain]);

      return rowCount !== 0;
    },

    async findByTokenHash(tokenHash: string): Promise<VerifiedWebsite | null> {
      const { rows } = await db.query<VerifiedWebsite>(
        "SELECT id, domain FROM websites WHERE dashboard_token_hash = $1",
        [tokenHash]
      );

      return rows[0] ?? null;
    },

    async deleteExpiredPending(): Promise<void> {
      await db.query("DELETE FROM pending_registrations WHERE expires_at <= now()");
    },

    async insertPending(data: PendingRegistrationInput): Promise<PendingRegistration> {
      const { rows } = await db.query<PendingRegistrationDatabaseRow>(
        `
          INSERT INTO pending_registrations (
            name,
            domain,
            timezone,
            verification_token,
            dashboard_token_hash,
            recovery_key_hash,
            expires_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(hours => $7))
          RETURNING ${PENDING_COLUMNS}
        `,
        [
          data.name,
          data.domain,
          data.timezone,
          data.verificationToken,
          data.dashboardAccessTokenHash,
          data.recoveryKeyHash,
          PENDING_LIFETIME_HOURS
        ]
      );

      const row = rows[0];

      if (!row) throw new Error("Failed to insert pending registration");

      return toPendingRegistration(row);
    },

    async findPendingByTokenHash(tokenHash: string): Promise<PendingRegistration | null> {
      const { rows } = await db.query<PendingRegistrationDatabaseRow>(
        `
          SELECT ${PENDING_COLUMNS}
          FROM pending_registrations
          WHERE dashboard_token_hash = $1 AND expires_at > now()
        `,
        [tokenHash]
      );

      return rows[0] ? toPendingRegistration(rows[0]) : null;
    },

    /**
     * Turns a pending registration into a website, under the same id, and drops every other
     * claim on the domain. Returns false if the registration no longer exists.
     */
    async activate({ id, domain }: PendingRegistration): Promise<boolean> {
      return withTransaction(db, async (client) => {
        // locking all claims in one order makes concurrent verifications of a domain take turns
        const { rows } = await client.query<{ id: string }>(
          "SELECT id FROM pending_registrations WHERE domain = $1 ORDER BY id FOR UPDATE",
          [domain]
        );

        if (!rows.some((row) => row.id === id)) return false;

        await client.query(
          `
            INSERT INTO websites (id, name, domain, timezone, dashboard_token_hash, recovery_key_hash)
            SELECT id, name, domain, timezone, dashboard_token_hash, recovery_key_hash
            FROM pending_registrations
            WHERE id = $1
          `,
          [id]
        );
        await client.query("DELETE FROM pending_registrations WHERE domain = $1", [domain]);

        return true;
      });
    }
  };
};
