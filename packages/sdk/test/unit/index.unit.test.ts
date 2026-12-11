import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEBSITE_ID } from "../helpers/events";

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
    vi.clearAllMocks();
    initialize.mockReset();
    initialize.mockReturnValue(tracker);
  });

  afterEach(() => {
    Reflect.deleteProperty(document, "currentScript");
    Reflect.deleteProperty(globalThis, "doem");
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

  it("exposes the tracker as a global as soon as the script runs", async () => {
    runningScript({ websiteId: "site-1" });

    await loadEntryPoint();

    expect(globalThis.doem).toBe(tracker);
  });

  it("does not expose a global when initialization throws", async () => {
    initialize.mockImplementation(() => {
      throw new Error("[DOEM] websiteId is required");
    });
    runningScript();

    await expect(loadEntryPoint()).rejects.toThrow("[DOEM] websiteId is required");
    expect(globalThis.doem).toBeUndefined();
  });

  it("throws when it was not loaded from a script element", async () => {
    Object.defineProperty(document, "currentScript", { value: null, configurable: true });

    await expect(loadEntryPoint()).rejects.toThrow("[DOEM] Unable to identify SDK script element.");
    expect(initialize).not.toHaveBeenCalled();
  });

  it("replays all Queued before the script loaded", async () => {
    Reflect.set(globalThis, "doem", {
      q: [
        ["trackPageView", []],
        ["track", ["signup", { plan: "free" }]]
      ]
    });

    runningScript({ website_id: "site-1" });
    await loadEntryPoint();

    expect(tracker.trackPageView).toHaveBeenCalledWith();
    expect(tracker.track).toHaveBeenCalledWith("signup", { plan: "free" });
    expect(tracker.trackPageView.mock.invocationCallOrder[0]).toBeLessThan(
      tracker.track.mock.invocationCallOrder[0]
    );
  });

  it("replaces the placeholder with the real tracker", async () => {
    Reflect.set(globalThis, "doem", { q: [] });
    runningScript({ websiteId: "site-1" });

    await loadEntryPoint();

    expect(globalThis.doem).toBe(tracker);
  });
});
