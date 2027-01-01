import type {
  RecoverTokenInput,
  RecoverTokenResponse,
  StartRecoveryResponse,
  VerifyRecoveryResponse
} from "@doem/shared";
import { generateSecret, hashSecret } from "../../utils/crypto.js";
import { ResourceNotFoundError, UnauthorizedError } from "../../errors/domain.errors.js";
import type { TxtLookup } from "../website/website.dns.js";
import { recoveryRepository } from "./recovery.repository.js";

type RecoveryRepository = ReturnType<typeof recoveryRepository>;

const RECORD_PREFIX = "_doem-recovery";

const noRequest = () =>
  new ResourceNotFoundError("No open recovery request. It may have expired or been used.");

export const recoveryService = (
  repo: RecoveryRepository,
  tokenSecret: string,
  lookupTxt: TxtLookup
) => {
  const hash = (secret: string) => hashSecret(secret, tokenSecret);

  return {
    /** For a lost dashboard token. The recovery key stays valid. */
    async recoverToken({ domain, recoveryKey }: RecoverTokenInput): Promise<RecoverTokenResponse> {
      const dashboardAccessToken = generateSecret();

      const replaced = await repo.replaceToken(
        domain,
        hash(recoveryKey),
        hash(dashboardAccessToken)
      );

      // one message for both cases, so that it does not say which part was wrong
      if (!replaced) throw new UnauthorizedError("Invalid domain or recovery key");

      return { dashboardAccessToken };
    },

    /**
     * For a lost or compromised recovery key. Nothing changes until `verify` succeeds. The DNS
     * value is public, so the request secret is what ties the recovery to whoever started it.
     */
    async start(domain: string): Promise<StartRecoveryResponse> {
      const websiteId = await repo.findWebsiteId(domain);
      if (!websiteId) throw new ResourceNotFoundError(`No website with domain ${domain}.`);

      await repo.deleteExpired();

      const requestSecret = generateSecret();
      const challenge = generateSecret();
      const expiresAt = await repo.insertChallenge(websiteId, hash(requestSecret), hash(challenge));

      return {
        requestSecret,
        expiresAt: expiresAt.toISOString(),
        verification: {
          recordType: "TXT",
          recordName: `${RECORD_PREFIX}.${domain}`,
          recordValue: challenge
        }
      };
    },

    async verify(requestSecret: string): Promise<VerifyRecoveryResponse> {
      const challenge = await repo.findChallenge(hash(requestSecret));
      if (!challenge) throw noRequest();

      const recordName = `${RECORD_PREFIX}.${challenge.domain}`;
      const values = await lookupTxt(recordName);

      // there can be several records, for example one left over from an earlier request
      if (!values.some((value) => hash(value) === challenge.challengeHash)) {
        return {
          status: "pending",
          domain: challenge.domain,
          recordName,
          expiresAt: challenge.expiresAt.toISOString()
        };
      }

      const dashboardAccessToken = generateSecret();
      const recoveryKey = generateSecret();
      const replaced = await repo.replaceCredentials(challenge, {
        dashboardAccessTokenHash: hash(dashboardAccessToken),
        recoveryKeyHash: hash(recoveryKey)
      });

      if (!replaced) throw noRequest();

      return {
        status: "recovered",
        websiteId: challenge.websiteId,
        domain: challenge.domain,
        dashboardAccessToken,
        recoveryKey
      };
    }
  };
};
