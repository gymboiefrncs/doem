import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withTransaction } from "../../src/utils/with-transaction.js";
import { buildTestApp, countRows, resetDB, type TestApp } from "../setup/app.js";

describe("withTransaction (real database)", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await buildTestApp();
  });
  beforeEach(() => resetDB(app));
  afterAll(() => app.close());

  const insertWebsite = (client: { query: (sql: string, params: string[]) => Promise<unknown> }) =>
    client.query(
      `INSERT INTO websites (name, domain, timezone, dashboard_token_hash, recovery_key_hash)
       VALUES ($1, $2, $3, $4, $5)`,
      ["Site", "tx.example.com", "UTC", "hash-1", "hash-2"]
    );

  it("returns what the operation returns", async () => {
    const result = await withTransaction(app.pg, async () => "done");

    expect(result).toBe("done");
  });

  it("commits the operation's writes when it succeeds", async () => {
    await withTransaction(app.pg, insertWebsite);

    expect(await countRows(app, "websites")).toBe(1);
  });

  it("rolls back the operation's writes and rethrows the same error when it fails", async () => {
    const failure = new Error("operation failed");

    await expect(
      withTransaction(app.pg, async (client) => {
        await insertWebsite(client);
        throw failure;
      })
    ).rejects.toBe(failure);

    expect(await countRows(app, "websites")).toBe(0);
  });

  it("does not let a failed operation's writes leak into the next transaction on the same connection", async () => {
    await withTransaction(app.pg, async (client) => {
      await insertWebsite(client);
      throw new Error("operation failed");
    }).catch(() => {});

    // the pool hands the same idle connection to the next caller, which then commits
    await withTransaction(app.pg, async () => {});

    expect(await countRows(app, "websites")).toBe(0);
  });

  it("gives every connection back to the pool, whether the operation succeeds or fails", async () => {
    // far more calls than the pool has connections, so a leak would leave the last ones waiting
    const calls = Array.from({ length: 30 }, (_, i) =>
      withTransaction(app.pg, async () => {
        if (i % 2 === 0) throw new Error("operation failed");
      })
    );

    const outcomes = await Promise.allSettled(calls);

    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(15);
    await expect(app.pg.query("SELECT 1")).resolves.toBeDefined();
  });
});
