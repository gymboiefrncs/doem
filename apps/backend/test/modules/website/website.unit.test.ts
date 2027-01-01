import { beforeEach, describe, expect, it, vi } from "vitest";
import { websiteService } from "../../../src/modules/website/website.service.js";
import { hashSecret } from "../../../src/utils/crypto.js";
import {
  DuplicateResourceError,
  ResourceNotFoundError
} from "../../../src/errors/domain.errors.js";
import { buildWebsiteInput } from "../../setup/factories.js";

const TOKEN_SECRET = "test-token-secret";

const repo = {
  isDomainRegistered: vi.fn(),
  findByTokenHash: vi.fn(),
  deleteExpiredPending: vi.fn(),
  insertPending: vi.fn(),
  findPendingByTokenHash: vi.fn(),
  activate: vi.fn()
};
const lookupTxt = vi.fn();
const service = websiteService(repo, TOKEN_SECRET, lookupTxt);

const input = buildWebsiteInput();
const pending = {
  id: "uuid",
  ...input,
  verificationToken: "dns-token",
  createdAt: "2027-01-01T00:00:00.000Z",
  expiresAt: "2027-01-03T00:00:00.000Z"
};

beforeEach(() => {
  vi.resetAllMocks();
  repo.isDomainRegistered.mockResolvedValue(false);
  repo.findByTokenHash.mockResolvedValue(null);
  repo.insertPending.mockResolvedValue(pending);
  repo.findPendingByTokenHash.mockResolvedValue(pending);
  repo.activate.mockResolvedValue(true);
  lookupTxt.mockResolvedValue(["dns-token"]);
});

describe("websiteService.register", () => {
  it("returns the secrets and the DNS record to add", async () => {
    const result = await service.register(input);

    expect(result).toMatchObject({
      id: "uuid",
      ...input,
      dashboardAccessToken: expect.any(String),
      recoveryKey: expect.any(String),
      verification: {
        recordType: "TXT",
        recordName: "_doem-verification.example.com",
        recordValue: "dns-token"
      }
    });
  });

  it("persists hashes, never the plaintext secrets", async () => {
    const { dashboardAccessToken, recoveryKey } = await service.register(input);
    const [row] = repo.insertPending.mock.calls[0]!;

    expect(row.dashboardAccessTokenHash).toBe(hashSecret(dashboardAccessToken, TOKEN_SECRET));
    expect(row.recoveryKeyHash).toBe(hashSecret(recoveryKey, TOKEN_SECRET));
    expect(Object.values(row)).not.toContain(dashboardAccessToken);
    expect(Object.values(row)).not.toContain(recoveryKey);
  });

  it("issues different secrets for every registration", async () => {
    const first = await service.register(input);
    const second = await service.register(input);
    const [firstRow] = repo.insertPending.mock.calls[0]!;
    const [secondRow] = repo.insertPending.mock.calls[1]!;

    expect(first.dashboardAccessToken).not.toBe(second.dashboardAccessToken);
    expect(first.recoveryKey).not.toBe(second.recoveryKey);
    expect(first.dashboardAccessToken).not.toBe(first.recoveryKey);
    expect(firstRow.verificationToken).not.toBe(secondRow.verificationToken);
  });

  it("refuses a domain that is already registered", async () => {
    repo.isDomainRegistered.mockResolvedValue(true);

    await expect(service.register(input)).rejects.toThrow(DuplicateResourceError);
    expect(repo.insertPending).not.toHaveBeenCalled();
  });
});

describe("websiteService.verify", () => {
  it("activates the website when the record holds the token", async () => {
    await expect(service.verify("token")).resolves.toMatchObject({ status: "verified" });
    expect(repo.activate).toHaveBeenCalledWith(pending);
  });

  it("stays pending when no record matches", async () => {
    lookupTxt.mockResolvedValue(["someone-else"]);

    await expect(service.verify("token")).resolves.toMatchObject({ status: "pending" });
    expect(repo.activate).not.toHaveBeenCalled();
  });

  it("skips the DNS lookup for a website that is already verified", async () => {
    repo.findByTokenHash.mockResolvedValue({ id: "uuid", domain: input.domain });

    await expect(service.verify("token")).resolves.toMatchObject({ status: "verified" });
    expect(lookupTxt).not.toHaveBeenCalled();
  });

  it("rejects a token with no pending registration", async () => {
    repo.findPendingByTokenHash.mockResolvedValue(null);

    await expect(service.verify("token")).rejects.toThrow(ResourceNotFoundError);
  });

  it("reports verified when a simultaneous request activated it first", async () => {
    repo.activate.mockResolvedValue(false);
    repo.findByTokenHash
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "uuid", domain: input.domain });

    await expect(service.verify("token")).resolves.toMatchObject({ status: "verified" });
  });

  it("reports a conflict when a rival registration won", async () => {
    repo.activate.mockResolvedValue(false);

    await expect(service.verify("token")).rejects.toThrow(DuplicateResourceError);
  });

  it("maps a unique-domain violation to DuplicateResourceError", async () => {
    repo.activate.mockRejectedValue({ code: "23505", constraint: "domain_unique_constraint" });

    await expect(service.verify("token")).rejects.toThrow(DuplicateResourceError);
  });

  it("rethrows unexpected errors untouched", async () => {
    const dbError = new Error("DB connection failed");
    repo.activate.mockRejectedValue(dbError);

    await expect(service.verify("token")).rejects.toBe(dbError);
  });
});
