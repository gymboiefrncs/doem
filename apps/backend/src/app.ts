import { STATUS_CODES } from "node:http";
import Fastify from "fastify";
import postgres from "@fastify/postgres";
import fastifyEnv from "@fastify/env";
import { envOptions } from "./config/env.js";
import { websiteRoutes } from "./modules/website/website.routes.js";
import { eventRoutes } from "./modules/event/event.routes.js";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { BaseError } from "./errors/domain.errors.js";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import { metricsRoutes } from "./modules/metrics/metrics.routes.js";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes.js";
import { recoveryRoutes } from "./modules/recovery/recovery.routes.js";

// Shorter than handlerTimeout, so the database stops a slow statement before the request is given up
const STATEMENT_TIMEOUT_MS = 8000;
// Postgres error code for a cancelled statement
const QUERY_CANCELED = "57014";

export const buildApp = async () => {
  const fastify = Fastify({
    logger: true,
    handlerTimeout: 10000,
    bodyLimit: 65536,
    trustProxy: true
  });

  await fastify.register(cookie);

  await fastify.register(cors, {
    origin: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
    credentials: true
  });

  await fastify.register(fastifyEnv, envOptions);

  await fastify.register(postgres, {
    connectionString: fastify.config.DATABASE_URL,
    statement_timeout: STATEMENT_TIMEOUT_MS
  });

  fastify.setErrorHandler((error, request, reply) => {
    if (error instanceof BaseError) {
      return reply.status(error.status).send({
        type: error.type,
        title: error.title,
        status: error.status,
        detail: error.detail
      });
    }

    if (error !== null && typeof error === "object") {
      const err = error as {
        code?: string;
        statusCode?: number;
        message?: string;
        validation?: Array<{ instancePath: string; message: string }>;
      };

      // for validation errors
      if (err.code === "FST_ERR_VALIDATION" && err.validation) {
        return reply.status(400).send({
          type: "about:blank",
          title: "Bad Request",
          status: 400,
          detail: "Validation failed",
          validationErrors: err.validation.map((e) => ({
            path: e.instancePath,
            message: e.message
          }))
        });
      }

      console.log(error);
      // for malformed JSON body
      if (err.code === "FST_ERR_CTP_INVALID_JSON_BODY") {
        return reply.status(400).send({
          type: "about:blank",
          title: "Bad Request",
          status: 400,
          detail: "Malformed JSON body",
          message: err.message
        });
      }

      if (err.code === "FST_ERR_HANDLER_TIMEOUT" || err.code === QUERY_CANCELED) {
        return reply.status(504).send({
          type: "about:blank",
          title: "Gateway timeout",
          status: 504,
          detail: "The request took too long to process"
        });
      }

      // other client errors raised by Fastify, such as 413 and 415, keep their status
      if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
        return reply.status(err.statusCode).send({
          type: "about:blank",
          title: STATUS_CODES[err.statusCode],
          status: err.statusCode,
          detail: err.message
        });
      }
    }

    return reply.status(500).send({
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "An unexpected error occurred."
    });
  });

  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  await fastify.register(websiteRoutes, { prefix: "/api/v1" });
  await fastify.register(eventRoutes, { prefix: "/api/v1" });
  await fastify.register(recoveryRoutes, { prefix: "/api/v1" });
  await fastify.register(dashboardRoutes, { prefix: "/api/v1/dashboard" });
  await fastify.register(metricsRoutes, { prefix: "/api/v1" });

  return fastify;
};
