import type { PostgresDb } from "@fastify/postgres";
import { withTransaction } from "../../utils/with-transaction.js";

const CHALLENGE_LIFETIME_HOURS = 48;

export interface RecoveryChallenge {
  id: string;
  websiteId: string;
  domain: string;
  challengeHash: string;
  expiresAt: Date;
}

export interface CredentialHashes {
  dashboardAccessTokenHash: string;
  recoveryKeyHash: string;
}

export const recoveryRepository = (db: PostgresDb) => {
  return {
    /** Replaces the dashboard token of the website, if the recovery key is its own. */
    async replaceToken(
      domain: string,
      recoveryKeyHash: string,
      dashboardAccessTokenHash: string
    ): Promise<boolean> {
      const { rowCount } = await db.query(
        `
          UPDATE websites
          SET dashboard_token_hash = $3, updated_at = now()
          WHERE domain = $1 AND recovery_key_hash = $2
        `,
        [domain, recoveryKeyHash, dashboardAccessTokenHash]
      );

      return rowCount === 1;
    },

    async findWebsiteId(domain: string): Promise<string | null> {
      const { rows } = await db.query<{ id: string }>("SELECT id FROM websites WHERE domain = $1", [
        domain
      ]);

      return rows[0]?.id ?? null;
    },

    async deleteExpired(): Promise<void> {
      await db.query("DELETE FROM website_recovery_challenges WHERE expires_at <= now()");
    },

    async insertChallenge(
      websiteId: string,
      requestSecretHash: string,
      challengeHash: string
    ): Promise<Date> {
      const { rows } = await db.query<{ expires_at: Date }>(
        `
          INSERT INTO website_recovery_challenges (
            website_id,
            request_secret_hash,
            challenge_hash,
            expires_at
          )
          VALUES ($1, $2, $3, now() + make_interval(hours => $4))
          RETURNING expires_at
        `,
        [websiteId, requestSecretHash, challengeHash, CHALLENGE_LIFETIME_HOURS]
      );

      const row = rows[0];

      if (!row) throw new Error("Failed to insert recovery challenge");

      return row.expires_at;
    },

    async findChallenge(requestSecretHash: string): Promise<RecoveryChallenge | null> {
      const { rows } = await db.query<RecoveryChallenge>(
        `
          SELECT
            c.id,
            c.website_id AS "websiteId",
            w.domain,
            c.challenge_hash AS "challengeHash",
            c.expires_at AS "expiresAt"
          FROM website_recovery_challenges c
          JOIN websites w ON w.id = c.website_id
          WHERE c.request_secret_hash = $1 AND c.expires_at > now()
        `,
        [requestSecretHash]
      );

      return rows[0] ?? null;
    },

    /**
     * Replaces both credentials and ends every open recovery of the website. Returns false if
     * the challenge was used up in the meantime.
     */
    async replaceCredentials(
      { id, websiteId }: RecoveryChallenge,
      hashes: CredentialHashes
    ): Promise<boolean> {
      return withTransaction(db, async (client) => {
        // makes simultaneous recoveries of one website take turns
        await client.query("SELECT 1 FROM websites WHERE id = $1 FOR NO KEY UPDATE", [websiteId]);

        const { rowCount } = await client.query(
          "SELECT 1 FROM website_recovery_challenges WHERE id = $1",
          [id]
        );
        if (rowCount === 0) return false;

        await client.query(
          `
            UPDATE websites
            SET dashboard_token_hash = $2, recovery_key_hash = $3, updated_at = now()
            WHERE id = $1
          `,
          [websiteId, hashes.dashboardAccessTokenHash, hashes.recoveryKeyHash]
        );
        await client.query("DELETE FROM website_recovery_challenges WHERE website_id = $1", [
          websiteId
        ]);

        return true;
      });
    }
  };
};
