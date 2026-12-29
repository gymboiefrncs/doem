import { beforeEach, describe, expect, it, vi } from "vitest";
import { websiteService } from "../../../src/modules/website/website.service.js";
import { hashSecret } from "../../../src/utils/crypto.js";
import { DuplicateResourceError } from "../../../src/errors/domain.errors.js";
import { buildWebsiteInput } from "../../setup/factories.js";

const TOKEN_SECRET = "test-token-secret";

describe("websiteService.register", () => {
  const repo = { insert: vi.fn() };
  const service = websiteService(repo, TOKEN_SECRET);
  const input = buildWebsiteInput();

  beforeEach(() => {
    repo.insert.mockReset();
    repo.insert.mockResolvedValue({ id: "uuid", ...input });
  });

  it("returns the saved website with one-time secrets", async () => {
    const result = await service.register(input);

    expect(result).toMatchObject({
      id: "uuid",
      ...input,
      dashboardAccessToken: expect.any(String),
      recoveryKey: expect.any(String)
    });
  });

  it("persists hashes, never the plaintext secrets", async () => {
    const { dashboardAccessToken, recoveryKey } = await service.register(input);
    const [row] = repo.insert.mock.calls[0]!;

    expect(row.dashboardAccessTokenHash).toBe(hashSecret(dashboardAccessToken, TOKEN_SECRET));
    expect(row.recoveryKeyHash).toBe(hashSecret(recoveryKey, TOKEN_SECRET));
    expect(Object.values(row)).not.toContain(dashboardAccessToken);
    expect(Object.values(row)).not.toContain(recoveryKey);
  });

  it("issues a different access token and recovery key for every website", async () => {
    const first = await service.register(input);
    const second = await service.register(input);

    expect(first.dashboardAccessToken).not.toBe(second.dashboardAccessToken);
    expect(first.recoveryKey).not.toBe(second.recoveryKey);
    expect(first.dashboardAccessToken).not.toBe(first.recoveryKey);
  });

  describe("when the repository fails", () => {
    it("maps a unique-domain violation to DuplicateResourceError", async () => {
      repo.insert.mockRejectedValue({ code: "23505", constraint: "domain_unique_constraint" });

      await expect(service.register(input)).rejects.toThrow(DuplicateResourceError);
    });

    it("does not mistake another unique violation for a duplicate domain", async () => {
      const otherViolation = { code: "23505", constraint: "some_other_constraint" };
      repo.insert.mockRejectedValue(otherViolation);

      await expect(service.register(input)).rejects.toBe(otherViolation);
    });

    it("rethrows unexpected errors untouched", async () => {
      const dbError = new Error("DB connection failed");
      repo.insert.mockRejectedValue(dbError);

      await expect(service.register(input)).rejects.toBe(dbError);
    });
  });
});
