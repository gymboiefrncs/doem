import type { ColumnDefinitions, MigrationBuilder } from "node-pg-migrate";

export const shorthands: ColumnDefinitions | undefined = undefined;

// Parent objects are no longer cataloged. Existing rows would keep taking up catalog slots.
// The type check constraint still allows "object", so instances running older code can keep
// ingesting events during a deploy.
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql("DELETE FROM property_paths WHERE data_type = 'object'");
}

// The deleted rows are not restored. This only lets earlier migrations be rolled back.
export async function down(): Promise<void> {}
