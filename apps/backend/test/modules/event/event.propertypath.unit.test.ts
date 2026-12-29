import { describe, expect, it } from "vitest";
import type { TrackEventInput } from "@doem/shared";
import {
  collectPropertyPaths,
  filterNewPropertyPaths,
  type DiscoveredPath
} from "../../../src/modules/event/event.helper.js";
import { buildTrackEventInput } from "../../setup/factories.js";

const indexed = (...events: TrackEventInput[]) => events.map((event, index) => ({ event, index }));

describe("collectPropertyPaths", () => {
  it("discovers nested properties and homogeneous primitive arrays", () => {
    const event = buildTrackEventInput({
      eventName: "product_viewed",
      properties: {
        user: {
          id: "user-123",
          active: true
        },
        tags: ["sale", "featured"],
        scores: [10, 20, 30],
        mixed: ["sale", 100, true],
        products: [{ name: "Laptop", price: 50000 }],
        empty: [],
        nullable: null
      }
    });

    const discovered = collectPropertyPaths(indexed(event));

    expect(discovered).toEqual([
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["user", "id"],
        dataType: "string"
      },
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["user", "active"],
        dataType: "boolean"
      },
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["tags"],
        dataType: "array"
      },
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["tags", "[]"],
        dataType: "string"
      },
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["scores"],
        dataType: "array"
      },
      {
        websiteId: event.websiteId,
        eventName: "product_viewed",
        path: ["scores", "[]"],
        dataType: "number"
      }
    ]);
  });

  it("deduplicates identical paths and types across accepted events", () => {
    const first = buildTrackEventInput({
      eventName: "page_view",
      properties: { plan: "free" }
    });

    const second = buildTrackEventInput({
      websiteId: first.websiteId,
      eventName: first.eventName,
      properties: { plan: "pro" }
    });

    const discovered = collectPropertyPaths(indexed(first, second));

    expect(discovered).toEqual([
      {
        websiteId: first.websiteId,
        eventName: first.eventName,
        path: ["plan"],
        dataType: "string"
      }
    ]);
  });
});

describe("filterNewPropertyPaths", () => {
  const makePath = (
    websiteId: string,
    eventName: string,
    path: string[],
    dataType: DiscoveredPath["dataType"]
  ): DiscoveredPath => ({
    websiteId,
    eventName,
    path,
    dataType
  });

  it("keeps only new path and type combinations", () => {
    const websiteId = "website-1";
    const eventName = "product_viewed";

    const existingPaths = [
      makePath(websiteId, eventName, ["productId"], "string"),
      makePath(websiteId, eventName, ["price"], "number")
    ];

    const discoveredPaths = [
      makePath(websiteId, eventName, ["productId"], "string"),
      makePath(websiteId, eventName, ["price"], "number"),
      makePath(websiteId, eventName, ["price"], "string"),
      makePath(websiteId, eventName, ["category"], "string")
    ];

    const result = filterNewPropertyPaths(discoveredPaths, existingPaths);

    expect(result).toEqual([
      makePath(websiteId, eventName, ["price"], "string"),
      makePath(websiteId, eventName, ["category"], "string")
    ]);
  });

  it("deduplicates new entries within the discovered batch", () => {
    const websiteId = "website-1";
    const eventName = "product_viewed";

    const newPath = makePath(websiteId, eventName, ["category"], "string");

    const result = filterNewPropertyPaths([newPath, newPath], []);

    expect(result).toEqual([newPath]);
  });

  it("treats the same path under different event names separately", () => {
    const websiteId = "website-1";

    const existing = makePath(websiteId, "page_view", ["url"], "string");
    const discovered = makePath(websiteId, "button_clicked", ["url"], "string");

    const result = filterNewPropertyPaths([discovered], [existing]);

    expect(result).toEqual([discovered]);
  });

  describe("event name limit", () => {
    const cataloged = Array.from({ length: 100 }, (_, index) => ({
      websiteId: "website-1",
      eventName: `event_${index}`
    }));

    it("skips a new event name once a website has 100", () => {
      const discovered = makePath("website-1", "one_too_many", ["plan"], "string");

      expect(filterNewPropertyPaths([discovered], [], cataloged)).toEqual([]);
    });

    it("still adds paths to an event name that is already cataloged", () => {
      const discovered = makePath("website-1", "event_0", ["plan"], "string");

      expect(filterNewPropertyPaths([discovered], [], cataloged)).toEqual([discovered]);
    });

    it("counts new event names within one batch", () => {
      const last = [
        makePath("website-1", "hundredth", ["plan"], "string"),
        makePath("website-1", "hundredth", ["price"], "number")
      ];
      const over = makePath("website-1", "one_too_many", ["plan"], "string");

      const result = filterNewPropertyPaths([...last, over], [], cataloged.slice(1));

      expect(result).toEqual(last);
    });

    it("counts each website separately", () => {
      const discovered = makePath("website-2", "signup", ["plan"], "string");

      expect(filterNewPropertyPaths([discovered], [], cataloged)).toEqual([discovered]);
    });
  });
});
