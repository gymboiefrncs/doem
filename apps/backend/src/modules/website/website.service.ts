import type {
  RegisterWebsiteInput,
  RegisterWebsiteResponse,
  VerifyWebsiteResponse
} from "@doem/shared";
import { generateSecret, hashSecret } from "../../utils/crypto.js";
import { websiteRepository } from "./website.repository.js";
import { DuplicateResourceError, ResourceNotFoundError } from "../../errors/domain.errors.js";
import type { TxtLookup } from "./website.dns.js";

type WebsiteRepository = ReturnType<typeof websiteRepository>;

const RECORD_PREFIX = "_doem-verification";

const verificationRecord = (domain: string, token: string) => ({
  recordType: "TXT" as const,
  recordName: `${RECORD_PREFIX}.${domain}`,
  recordValue: token
});

const domainTaken = (domain: string) =>
  new DuplicateResourceError(`Website with domain ${domain} already exists.`);

export const websiteService = (
  repo: WebsiteRepository,
  tokenSecret: string,
  lookupTxt: TxtLookup
) => {
  return {
    /**
     * Starts a registration. The website only exists once `verify` finds the DNS record. Several
     * registrations can be pending for one domain, so that nobody can block its real owner.
     */
    async register(data: RegisterWebsiteInput): Promise<RegisterWebsiteResponse> {
      const { name, domain, timezone } = data;

      if (await repo.isDomainRegistered(domain)) throw domainTaken(domain);

      await repo.deleteExpiredPending();

      const dashboardAccessToken = generateSecret();
      const recoveryKey = generateSecret();

      const pending = await repo.insertPending({
        name,
        domain,
        timezone,
        verificationToken: generateSecret(),
        dashboardAccessTokenHash: hashSecret(dashboardAccessToken, tokenSecret),
        recoveryKeyHash: hashSecret(recoveryKey, tokenSecret)
      });

      return {
        id: pending.id,
        name: pending.name,
        domain: pending.domain,
        timezone: pending.timezone,
        dashboardAccessToken,
        recoveryKey,
        createdAt: pending.createdAt,
        expiresAt: pending.expiresAt,
        verification: verificationRecord(pending.domain, pending.verificationToken)
      };
    },

    async verify(dashboardToken: string): Promise<VerifyWebsiteResponse> {
      const tokenHash = hashSecret(dashboardToken, tokenSecret);
      const verified = ({ id, domain }: { id: string; domain: string }) => ({
        status: "verified" as const,
        websiteId: id,
        domain
      });

      const existing = await repo.findByTokenHash(tokenHash);
      if (existing) return verified(existing);

      const pending = await repo.findPendingByTokenHash(tokenHash);
      if (!pending) {
        const activated = await repo.findByTokenHash(tokenHash);
        if (activated) return verified(activated);
        throw new ResourceNotFoundError("No pending registration. It may have expired.");
      }

      const record = verificationRecord(pending.domain, pending.verificationToken);
      const values = await lookupTxt(record.recordName);

      if (!values.includes(record.recordValue)) {
        return {
          status: "pending",
          websiteId: pending.id,
          domain: pending.domain,
          expiresAt: pending.expiresAt,
          verification: record
        };
      }

      try {
        if (await repo.activate(pending)) return verified(pending);
      } catch (error) {
        const { code, constraint } = error as { code?: string; constraint?: string };
        if (code === "23505" && constraint === "domain_unique_constraint") {
          throw domainTaken(pending.domain);
        }
        throw error;
      }

      // another request got there first, either for this registration or for a rival one
      const activated = await repo.findByTokenHash(tokenHash);
      if (activated) return verified(activated);

      throw domainTaken(pending.domain);
    }
  };
};
