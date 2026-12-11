import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { initialize } = vi.hoisted(() => ({ initialize: vi.fn() }));

vi.mock("../../src/client", () => ({ initialize }));

const tracker = { track: vi.fn(), trackPageView: vi.fn(), destroy: vi.fn() };

/** What the browser sets while a classic script runs: the element that loaded it. */
const runningScript = (dataset: Record<string, string> = {}) => {
  const script = document.createElement("script");
  Object.assign(script.dataset, dataset);
  Object.defineProperty(document, "currentScript", { value: script, configurable: true });
  return script;
};

/** The entry point does its work as soon as it is evaluated, so every test loads it afresh. */
const loadEntryPoint = () => import("../../src/index");

describe("script-tag entry point", () => {
  beforeEach(() => {
    vi.resetModules();
    initialize.mockReset();
    initialize.mockResolvedValue(tracker);
  });

  afterEach(() => {
    Reflect.deleteProperty(document, "currentScript");
    Reflect.deleteProperty(window, "doem");
    Reflect.deleteProperty(window, "doemReady");
    vi.restoreAllMocks();
  });

  it("starts the SDK with the script's data attributes", async () => {
    runningScript({ websiteId: "site-1", apiUrl: "https://api.example.com/v1" });

    await loadEntryPoint();

    expect(initialize).toHaveBeenCalledWith({
      websiteId: "site-1",
      apiUrl: "https://api.example.com/v1"
    });
  });

  it("leaves the API URL to the SDK's default when data-api-url is missing", async () => {
    runningScript({ websiteId: "site-1" });

    await loadEntryPoint();

    expect(initialize).toHaveBeenCalledWith({ websiteId: "site-1", apiUrl: undefined });
  });

  it("exposes the tracker as window.doem once it is ready", async () => {
    runningScript({ websiteId: "site-1" });

    await loadEntryPoint();

    await expect(window.doemReady).resolves.toBe(tracker);
    expect(window.doem).toBe(tracker);
  });

  it("logs an initialization failure and keeps it visible through window.doemReady", async () => {
    const error = new Error("idb failed");
    initialize.mockRejectedValue(error);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    runningScript({ websiteId: "site-1" });

    await loadEntryPoint();

    await expect(window.doemReady).rejects.toBe(error);
    expect(consoleError).toHaveBeenCalledWith("[DOEM] Failed to initialize SDK:", error);
    expect(window.doem).toBeUndefined();
  });

  it("throws when it was not loaded from a script element", async () => {
    Object.defineProperty(document, "currentScript", { value: null, configurable: true });

    await expect(loadEntryPoint()).rejects.toThrow("[DOEM] Unable to identify SDK script element.");
    expect(initialize).not.toHaveBeenCalled();
  });
});
