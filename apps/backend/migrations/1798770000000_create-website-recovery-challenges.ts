import type { ColumnDefinitions, MigrationBuilder } from "node-pg-migrate";

export const shorthands: ColumnDefinitions | undefined = undefined;

// Open recoveries by DNS. A website can have several, so that nobody can overwrite another's.
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("website_recovery_challenges", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("uuidv7()")
    },
    website_id: {
      type: "uuid",
      notNull: true,
      references: "websites(id)",
      onDelete: "CASCADE"
    },
    request_secret_hash: {
      type: "text",
      notNull: true,
      unique: true
    },
    challenge_hash: {
      type: "text",
      notNull: true
    },
    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("current_timestamp")
    },
    expires_at: {
      type: "timestamptz",
      notNull: true
    }
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("website_recovery_challenges");
}
