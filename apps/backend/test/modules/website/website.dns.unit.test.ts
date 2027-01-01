import { beforeEach, describe, expect, it, vi } from "vitest";
import { lookupTxt } from "../../../src/modules/website/website.dns.js";
import { ServiceUnavailableError } from "../../../src/errors/domain.errors.js";

const { resolveTxt } = vi.hoisted(() => ({ resolveTxt: vi.fn() }));

vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolveTxt = resolveTxt;
    cancel = vi.fn();
  }
}));

const dnsError = (code: string) => Object.assign(new Error(code), { code });

describe("lookupTxt", () => {
  beforeEach(() => {
    resolveTxt.mockReset();
  });

  it("joins the chunks of each record", async () => {
    resolveTxt.mockResolvedValue([["abc", "def"], ["other"]]);

    await expect(lookupTxt("_doem-verification.example.com")).resolves.toEqual(["abcdef", "other"]);
  });

  it.each(["ENOTFOUND", "ENODATA"])("treats %s as no records", async (code) => {
    resolveTxt.mockRejectedValue(dnsError(code));

    await expect(lookupTxt("example.com")).resolves.toEqual([]);
  });

  it.each(["ETIMEOUT", "ESERVFAIL", "ECANCELLED"])("reports %s as unavailable", async (code) => {
    resolveTxt.mockRejectedValue(dnsError(code));

    await expect(lookupTxt("example.com")).rejects.toThrow(ServiceUnavailableError);
  });
});
