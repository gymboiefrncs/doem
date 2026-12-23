import type { ColumnDefinitions, MigrationBuilder } from "node-pg-migrate";

export const shorthands: ColumnDefinitions | undefined = undefined;

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("property_paths", {
    website_id: {
      type: "uuid",
      notNull: true,
      references: "websites(id)",
      onDelete: "CASCADE"
    },
    event_name: {
      type: "varchar(255)",
      notNull: true
    },
    path: {
      type: "text[]",
      notNull: true
    },
    data_type: {
      type: "text",
      notNull: true
    },
    first_seen_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("NOW()")
    },
    last_seen_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("NOW()")
    }
  });

  pgm.addConstraint("property_paths", "property_paths_pkey", {
    primaryKey: ["website_id", "event_name", "path", "data_type"]
  });

  pgm.addConstraint("property_paths", "property_paths_type_check", {
    check: "data_type IN ('string', 'number', 'boolean', 'object', 'array')"
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("property_paths");
}
