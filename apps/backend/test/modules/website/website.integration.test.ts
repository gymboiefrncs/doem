import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashSecret } from "../../../src/utils/crypto.js";
import { DuplicateResourceError } from "../../../src/errors/domain.errors.js";
import { buildTestApp, countRows, createWebsite, resetDB, type TestApp } from "../../setup/app.js";
import { buildWebsiteInput } from "../../setup/factories.js";

describe("website registration (service + real database)", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await buildTestApp();
  });
  beforeEach(() => resetDB(app));
  afterAll(() => app.close());

  it("persists the website with hashed secrets", async () => {
    const input = buildWebsiteInput();
    const result = await createWebsite(app, input);

    const { rows } = await app.pg.query("SELECT * FROM websites WHERE id = $1", [result.id]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(input);
    expect(rows[0].dashboard_token_hash).toBe(
      hashSecret(result.dashboardAccessToken, app.config.TOKEN_SECRET)
    );
    expect(rows[0].recovery_key_hash).toBe(hashSecret(result.recoveryKey, app.config.TOKEN_SECRET));
  });

  it("never stores the plaintext secrets", async () => {
    const { id, dashboardAccessToken, recoveryKey } = await createWebsite(app);

    const { rows } = await app.pg.query("SELECT * FROM websites WHERE id = $1", [id]);

    expect(Object.values(rows[0])).not.toContain(dashboardAccessToken);
    expect(Object.values(rows[0])).not.toContain(recoveryKey);
  });

  it("rejects a duplicate domain and keeps the first website", async () => {
    const input = buildWebsiteInput();
    const first = await createWebsite(app, input);

    await expect(createWebsite(app, input)).rejects.toThrow(DuplicateResourceError);

    expect(await countRows(app, "websites")).toBe(1);
    const { rows } = await app.pg.query("SELECT id FROM websites");
    expect(rows).toEqual([{ id: first.id }]);
  });

  it("allows different websites to share a name", async () => {
    await createWebsite(app, { name: "Same name" });

    await expect(createWebsite(app, { name: "Same name" })).resolves.toBeDefined();
    expect(await countRows(app, "websites")).toBe(2);
  });
});
