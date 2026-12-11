import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readStored, storageKey, writeStored } from "../../src/local-storage";

const blocked = () => new DOMException("blocked", "SecurityError");

describe("storageKey", () => {
  it("namespaces the key by kind and website", () => {
    expect(storageKey("visitor", "site-1")).toBe("doem:visitor:site-1");
    expect(storageKey("session", "site-1")).toBe("doem:session:site-1");
  });
});

describe("readStored / writeStored", () => {
  // The in-memory fallback lives as long as the module, so every test uses a key of its own.
  let key: string;

  beforeEach(() => {
    localStorage.clear();
    key = storageKey("visitor", crypto.randomUUID());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null for a key that was never written", () => {
    expect(readStored(key)).toBeNull();
  });

  it("round-trips a value through localStorage", () => {
    writeStored(key, "value");

    expect(localStorage.getItem(key)).toBe("value");
    expect(readStored(key)).toBe("value");
  });

  it("overwrites an earlier value", () => {
    writeStored(key, "first");
    writeStored(key, "second");

    expect(readStored(key)).toBe("second");
  });

  describe("when localStorage refuses writes (blocked site data, full quota)", () => {
    beforeEach(() => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw blocked();
      });
    });

    it("does not throw and still returns the value for the rest of the page", () => {
      expect(() => writeStored(key, "value")).not.toThrow();

      expect(readStored(key)).toBe("value");
    });
  });

  describe("when localStorage cannot be used at all", () => {
    beforeEach(() => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw blocked();
      });
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw blocked();
      });
    });

    it("returns null for a key that was never written instead of throwing", () => {
      expect(readStored(key)).toBeNull();
    });

    it("returns what was written earlier in the page", () => {
      writeStored(key, "value");

      expect(readStored(key)).toBe("value");
    });
  });
});
