import type { ColumnDefinitions, MigrationBuilder } from "node-pg-migrate";

export const shorthands: ColumnDefinitions | undefined = undefined;

// Registrations waiting for DNS verification. The domain is deliberately not unique.
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("pending_registrations", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("uuidv7()")
    },
    name: {
      type: "varchar(100)",
      notNull: true
    },
    domain: {
      type: "varchar(255)",
      notNull: true
    },
    timezone: {
      type: "varchar(100)",
      notNull: true
    },
    verification_token: {
      type: "text",
      notNull: true
    },
    dashboard_token_hash: {
      type: "text",
      notNull: true,
      unique: true
    },
    recovery_key_hash: {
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
  pgm.dropTable("pending_registrations");
}
