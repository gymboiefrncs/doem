import { afterEach, describe, expect, it, vi } from "vitest";
import { createBatcher } from "../../src/batcher";
import type { EventStorage } from "../../src/storage";
import type { Transport } from "../../src/transport";
import { makeEvent } from "../helpers/events";

describe("batcher", () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("warns when saving an event made the storage drop older ones", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = {
      addEvent: vi.fn().mockResolvedValue(101),
      getPendingEvents: vi.fn().mockResolvedValue([])
    } as unknown as EventStorage;

    await createBatcher(storage, {} as Transport).addEvent(makeEvent("event-1"));

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("101"));
  });

  it("does not warn when nothing was dropped", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = {
      addEvent: vi.fn().mockResolvedValue(0),
      getPendingEvents: vi.fn().mockResolvedValue([])
    } as unknown as EventStorage;

    await createBatcher(storage, {} as Transport).addEvent(makeEvent("event-1"));

    expect(warn).not.toHaveBeenCalled();
  });
});
