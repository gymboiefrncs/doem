import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashSecret } from "../../../src/utils/crypto.js";
import { websiteRepository } from "../../../src/modules/website/website.repository.js";
import { websiteService } from "../../../src/modules/website/website.service.js";
import {
  DuplicateResourceError,
  ResourceNotFoundError
} from "../../../src/errors/domain.errors.js";
import { buildTestApp, countRows, createWebsite, resetDB, type TestApp } from "../../setup/app.js";
import { buildWebsiteInput } from "../../setup/factories.js";

describe("website registration (service + real database)", () => {
  let app: TestApp;
  // the TXT values that the fake DNS currently returns
  let published: string[];

  const service = () =>
    websiteService(websiteRepository(app.pg), app.config.TOKEN_SECRET, async () => published);

  const pendingCount = async () => {
    const { rows } = await app.pg.query("SELECT count(*)::int AS n FROM pending_registrations");
    return rows[0].n as number;
  };

  beforeAll(async () => {
    app = await buildTestApp();
  });
  beforeEach(async () => {
    published = [];
    await resetDB(app);
  });
  afterAll(() => app.close());

  it("creates no website before verification", async () => {
    const { dashboardAccessToken } = await service().register(buildWebsiteInput());

    await expect(service().verify(dashboardAccessToken)).resolves.toMatchObject({
      status: "pending"
    });
    expect(await countRows(app, "websites")).toBe(0);
    expect(await pendingCount()).toBe(1);
  });

  it("moves the verified registration into websites, keeping its id and hashed secrets", async () => {
    const input = buildWebsiteInput();
    const result = await createWebsite(app, input);

    const { rows } = await app.pg.query("SELECT * FROM websites WHERE id = $1", [result.id]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(input);
    expect(rows[0].dashboard_token_hash).toBe(
      hashSecret(result.dashboardAccessToken, app.config.TOKEN_SECRET)
    );
    expect(rows[0].recovery_key_hash).toBe(hashSecret(result.recoveryKey, app.config.TOKEN_SECRET));
    expect(Object.values(rows[0])).not.toContain(result.dashboardAccessToken);
    expect(Object.values(rows[0])).not.toContain(result.recoveryKey);
    expect(await pendingCount()).toBe(0);
  });

  it("gives the domain to whoever publishes their token, not to whoever came first", async () => {
    const squatter = await service().register(buildWebsiteInput());
    const owner = await service().register(buildWebsiteInput());
    published = [owner.verification.recordValue];

    await expect(service().verify(squatter.dashboardAccessToken)).resolves.toMatchObject({
      status: "pending"
    });
    await expect(service().verify(owner.dashboardAccessToken)).resolves.toMatchObject({
      status: "verified",
      websiteId: owner.id
    });
    await expect(service().verify(squatter.dashboardAccessToken)).rejects.toThrow(
      ResourceNotFoundError
    );
    expect(await pendingCount()).toBe(0);
  });

  it("creates one website when simultaneous rivals both have a record", async () => {
    const first = await service().register(buildWebsiteInput());
    const second = await service().register(buildWebsiteInput());
    published = [first.verification.recordValue, second.verification.recordValue];

    const results = await Promise.allSettled([
      service().verify(first.dashboardAccessToken),
      service().verify(second.dashboardAccessToken)
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await countRows(app, "websites")).toBe(1);
    expect(await pendingCount()).toBe(0);
  });

  it("answers verified to simultaneous requests for one registration", async () => {
    const { dashboardAccessToken, verification } = await service().register(buildWebsiteInput());
    published = [verification.recordValue];

    const results = await Promise.all([
      service().verify(dashboardAccessToken),
      service().verify(dashboardAccessToken)
    ]);

    expect(results.map((result) => result.status)).toEqual(["verified", "verified"]);
    expect(await countRows(app, "websites")).toBe(1);
  });

  it("expires after 48 hours, and is deleted by the next registration", async () => {
    const old = await service().register(buildWebsiteInput());
    expect(Date.parse(old.expiresAt) - Date.parse(old.createdAt)).toBe(48 * 60 * 60 * 1000);

    await app.pg.query("UPDATE pending_registrations SET expires_at = now()");
    published = [old.verification.recordValue];

    await expect(service().verify(old.dashboardAccessToken)).rejects.toThrow(ResourceNotFoundError);
    await service().register(buildWebsiteInput());
    expect(await pendingCount()).toBe(1);
  });

  it("rejects a registration for a verified domain", async () => {
    const input = buildWebsiteInput();
    await createWebsite(app, input);

    await expect(service().register(input)).rejects.toThrow(DuplicateResourceError);
    expect(await pendingCount()).toBe(0);
  });

  it("allows different websites to share a name", async () => {
    await createWebsite(app, { name: "Same name" });

    await expect(createWebsite(app, { name: "Same name" })).resolves.toBeDefined();
    expect(await countRows(app, "websites")).toBe(2);
  });
});
