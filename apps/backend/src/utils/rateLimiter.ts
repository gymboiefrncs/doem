import { FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";

export interface RateLimiterOptions {
  keyPrefix: string;
  points: number;
  duration: number;
  key?: (request: FastifyRequest) => string | null;
}

export const createRateLimiter = ({
  keyPrefix,
  points,
  duration,
  key = (request) => request.ip
}: RateLimiterOptions): preHandlerAsyncHookHandler => {
  const limiter = new RateLimiterMemory({ keyPrefix, points, duration });

  return async (request, reply) => {
    const bucket = key(request);
    if (bucket === null) return;

    try {
      await limiter.consume(bucket);
    } catch (error) {
      if (!(error instanceof RateLimiterRes)) throw error;

      return reply
        .header("Retry-After", Math.max(1, Math.ceil(error.msBeforeNext / 1000)))
        .status(429)
        .send({
          type: "about:blank",
          title: "Too Many Requests",
          status: 429,
          detail: "Rate limit exceeded"
        });
    }
  };
};

/**
 * Key is the IP address of the requestor. We cant use websiteId because it is public
 */
export const limitRegistration = createRateLimiter({
  keyPrefix: "website",
  points: 5,
  duration: 60 * 60
});

export const limitVerification = createRateLimiter({
  keyPrefix: "website-verify",
  points: 5,
  duration: 60
});

export const limitTokenRecovery = createRateLimiter({
  keyPrefix: "recovery-token",
  points: 5,
  duration: 15 * 60
});

export const limitRecoveryStart = createRateLimiter({
  keyPrefix: "recovery-start",
  points: 5,
  duration: 60 * 60
});

export const limitRecoveryVerification = createRateLimiter({
  keyPrefix: "recovery-verify",
  points: 5,
  duration: 60
});

export const limitByIp = createRateLimiter({
  keyPrefix: "track-event",
  points: 120,
  duration: 60
});

export const limitBySite = createRateLimiter({
  keyPrefix: "events-site",
  points: 60,
  duration: 60,
  key: (request) => {
    const id = (request.body as { events?: { websiteId?: unknown }[] })?.events?.[0]?.websiteId;
    // lower cased, so that changing the case does not give a new allowance
    return typeof id === "string" ? `${request.ip}:${id.toLowerCase()}` : null;
  }
});

export const limitDashboardAccess = createRateLimiter({
  keyPrefix: "dashboard-access",
  points: 15,
  duration: 15 * 60
});

// shared by all dashboard GET routes
export const limitDashboardReads = createRateLimiter({
  keyPrefix: "dashboard-read",
  points: 120,
  duration: 60
});

export const limitDashboardQuery = createRateLimiter({
  keyPrefix: "dashboard-query",
  points: 30,
  duration: 60
});
