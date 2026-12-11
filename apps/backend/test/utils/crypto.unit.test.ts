import { describe, expect, it } from "vitest";
import { generateSecret, hashSecret } from "../../src/utils/crypto.js";

describe("generateSecret", () => {
  it("returns 32 random bytes as 64 hex characters", () => {
    expect(generateSecret()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns a different secret every time", () => {
    const secrets = new Set(Array.from({ length: 50 }, () => generateSecret()));

    expect(secrets.size).toBe(50);
  });
});

describe("hashSecret", () => {
  it("returns the same hash for the same secret and pepper", () => {
    expect(hashSecret("secret", "pepper")).toBe(hashSecret("secret", "pepper"));
  });

  it("returns a 64 character hex digest that does not contain the secret", () => {
    const hash = hashSecret("secret", "pepper");

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("secret");
  });

  it("returns a different hash for a different secret", () => {
    expect(hashSecret("secret-a", "pepper")).not.toBe(hashSecret("secret-b", "pepper"));
  });

  it("returns a different hash for a different pepper", () => {
    expect(hashSecret("secret", "pepper-a")).not.toBe(hashSecret("secret", "pepper-b"));
  });
});
