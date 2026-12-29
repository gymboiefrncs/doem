import Fastify, { type FastifyRequest, type preHandlerAsyncHookHandler } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "../../src/utils/rateLimiter.js";

/** The same key the event route uses for its per-site limit: `ip:websiteId`. */
const siteKey = (request: FastifyRequest) => {
  const id = (request.body as { events?: { websiteId?: unknown }[] })?.events?.[0]?.websiteId;
  return typeof id === "string" ? `${request.ip}:${id}` : null;
};

const apps: ReturnType<typeof Fastify>[] = [];

/** A bare app with one route, so these tests need neither the database nor the real routes. */
const buildApp = (preHandler: preHandlerAsyncHookHandler | preHandlerAsyncHookHandler[]) => {
  const app = Fastify();
  app.post("/events", { preHandler }, async (_request, reply) =>
    reply.status(202).send({ ok: true })
  );
  apps.push(app);
  return app;
};

const post = (app: ReturnType<typeof buildApp>, ip: string, websiteId?: unknown) =>
  app.inject({
    method: "POST",
    url: "/events",
    remoteAddress: ip,
    payload: websiteId === undefined ? {} : { events: [{ websiteId }] }
  });

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("createRateLimiter (by IP)", () => {
  it("lets requests through until the limit is used up", async () => {
    const app = buildApp(createRateLimiter({ keyPrefix: "t", points: 3, duration: 60 }));

    for (let i = 0; i < 3; i++) {
      expect((await post(app, "1.1.1.1")).statusCode).toBe(202);
    }
  });

  it("answers 429 with a Retry-After header once the limit is passed", async () => {
    const app = buildApp(createRateLimiter({ keyPrefix: "t", points: 2, duration: 60 }));
    await post(app, "1.1.1.1");
    await post(app, "1.1.1.1");

    const blocked = await post(app, "1.1.1.1");

    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ title: "Too Many Requests", status: 429 });
    const retryAfter = Number(blocked.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it("counts each IP separately", async () => {
    const app = buildApp(createRateLimiter({ keyPrefix: "t", points: 1, duration: 60 }));
    await post(app, "1.1.1.1");

    expect((await post(app, "1.1.1.1")).statusCode).toBe(429);
    expect((await post(app, "2.2.2.2")).statusCode).toBe(202);
  });

  it("lets requests through again once the window has passed", async () => {
    // only Date and timers are faked, because inject needs the real setImmediate
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const app = buildApp(createRateLimiter({ keyPrefix: "t", points: 1, duration: 60 }));
    await post(app, "1.1.1.1");
    expect((await post(app, "1.1.1.1")).statusCode).toBe(429);

    await vi.advanceTimersByTimeAsync(61_000);

    expect((await post(app, "1.1.1.1")).statusCode).toBe(202);
  });

  it("keeps separate counts for separate limiters", async () => {
    const first = buildApp(createRateLimiter({ keyPrefix: "first", points: 1, duration: 60 }));
    const second = buildApp(createRateLimiter({ keyPrefix: "second", points: 1, duration: 60 }));
    await post(first, "1.1.1.1");

    expect((await post(first, "1.1.1.1")).statusCode).toBe(429);
    expect((await post(second, "1.1.1.1")).statusCode).toBe(202);
  });
});

describe("createRateLimiter (by IP and website)", () => {
  const limiters = (ipPoints: number, sitePoints: number) => [
    createRateLimiter({ keyPrefix: "ip", points: ipPoints, duration: 60 }),
    createRateLimiter({ keyPrefix: "site", points: sitePoints, duration: 60, key: siteKey })
  ];

  it("counts each website separately for the same IP", async () => {
    const app = buildApp(limiters(100, 1));
    await post(app, "1.1.1.1", "site-a");

    expect((await post(app, "1.1.1.1", "site-a")).statusCode).toBe(429);
    expect((await post(app, "1.1.1.1", "site-b")).statusCode).toBe(202);
  });

  it("does not let one IP use up another IP's allowance for the same website", async () => {
    const app = buildApp(limiters(100, 1));
    await post(app, "6.6.6.6", "victim-site");
    expect((await post(app, "6.6.6.6", "victim-site")).statusCode).toBe(429);

    expect((await post(app, "1.1.1.1", "victim-site")).statusCode).toBe(202);
  });

  it("still stops an IP that sends a new website ID with every request", async () => {
    const app = buildApp(limiters(3, 2));

    for (const id of ["a", "b", "c"]) {
      expect((await post(app, "6.6.6.6", id)).statusCode).toBe(202);
    }
    expect((await post(app, "6.6.6.6", "d")).statusCode).toBe(429);
  });

  it.each([
    ["has no events", undefined],
    ["has a website ID that is not a string", 123]
  ])("skips the per-site limit when the body %s, and does not crash", async (_name, websiteId) => {
    const app = buildApp(limiters(100, 1));

    for (let i = 0; i < 3; i++) {
      expect((await post(app, "1.1.1.1", websiteId)).statusCode).toBe(202);
    }
  });

  it("still applies the IP limit when the per-site limit is skipped", async () => {
    const app = buildApp(limiters(2, 100));
    await post(app, "1.1.1.1");
    await post(app, "1.1.1.1");

    expect((await post(app, "1.1.1.1")).statusCode).toBe(429);
  });
});
