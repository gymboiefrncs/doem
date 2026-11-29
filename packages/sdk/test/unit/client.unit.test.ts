import { beforeEach, describe, expect, it, vi } from "vitest";

import { initialize } from "../../src/client";
import { createTracker } from "../../src/tracker";

vi.mock("../../src/tracker", () => ({
  createTracker: vi.fn().mockResolvedValue({
    track: vi.fn(),
    trackPageView: vi.fn()
  })
}));

describe("initialize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws when websiteId is missing", async () => {
    await expect(() => initialize({ websiteId: undefined })).rejects.toThrow(
      "[DOEM] websiteId is required"
    );
    expect(createTracker).not.toHaveBeenCalled();
  });

  it("creates a tracker with the default API URL", async () => {
    const websiteId = "test-website-id";

    const result = await initialize({ websiteId });

    expect(createTracker).toHaveBeenCalledWith({
      websiteId,
      apiUrl: "http://localhost:3000/api/v1"
    });
    expect(result).toHaveProperty("track");
  });
});
