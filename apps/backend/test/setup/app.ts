import { randomUUID } from "node:crypto";
import { buildApp } from "../../src/app.js";
import { websiteRepository } from "../../src/modules/website/website.repository.js";
import { websiteService } from "../../src/modules/website/website.service.js";
import { buildWebsiteInput } from "./factories.js";

export async function buildTestApp() {
  const app = await buildApp();
  await app.ready();
  return app;
}

export type TestApp = Awaited<ReturnType<typeof buildTestApp>>;

export const resetDB = async (app: TestApp) => {
  return app.pg.query("TRUNCATE TABLE websites RESTART IDENTITY CASCADE");
};

/**
 * Registers a website through the service, so tests of other modules can set one up without
 * depending on the HTTP endpoint. Every call gets its own domain, since domains are unique.
 */
export const createWebsite = (
  app: TestApp,
  overrides: Parameters<typeof buildWebsiteInput>[0] = {}
) =>
  websiteService(websiteRepository(app.pg), app.config.TOKEN_SECRET).register(
    buildWebsiteInput({ domain: `${randomUUID()}.com`, ...overrides })
  );

type Table = "websites" | "visitors" | "sessions" | "events";

/** Number of rows in a table, or only the ones that belong to one website. */
export const countRows = async (app: TestApp, table: Table, websiteId?: string) => {
  const { rows } =
    table === "websites" || websiteId === undefined
      ? await app.pg.query(`SELECT count(*)::int AS n FROM ${table}`)
      : await app.pg.query(`SELECT count(*)::int AS n FROM ${table} WHERE website_id = $1`, [
          websiteId
        ]);
  return rows[0].n as number;
};
