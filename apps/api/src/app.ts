import Fastify, { type FastifyInstance } from "fastify";
import { type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifySensible from "@fastify/sensible";
import Redis from "ioredis";
import type { DbClient } from "@openbase/database";
import { loadEnv, type Env } from "./config/env";
import { errorHandlerPlugin } from "./plugins/errors";
import { healthPlugin } from "./plugins/health";
import { rawBodyPlugin } from "./plugins/raw-body";
import { authPlugin, type AuthPluginOptions } from "./plugins/auth";
import { swaggerPlugin } from "./plugins/swagger";
import { createAppServices, type AppServices } from "./services/index";
import { v1Routes } from "./routes/v1/index";
import type { TemporalWorkflowInspector } from "./lib/temporal-status";

export interface BuildAppOptions {
  env?: Env;
  db?: DbClient;
  redis?: Redis;
  checkTemporal?: () => Promise<boolean>;
  temporalInspector?: TemporalWorkflowInspector;
  auth?: Omit<AuthPluginOptions, "env" | "getDb">;
  services?: AppServices;
}

function parseCorsOrigin(corsOrigin: string): boolean | string[] {
  const trimmed = corsOrigin.trim();
  if (trimmed === "*") {
    return true;
  }
  return trimmed
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const env = options.env || loadEnv();

  const app = Fastify({
    requestIdHeader: "x-request-id",
    trustProxy: env.TRUST_PROXY,
    ajv: {
      customOptions: {
        removeAdditional: false,
        allErrors: true,
      },
    },
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.LOG_LEVEL,
            redact: {
              paths: [
                "req.headers.authorization",
                'req.headers["x-api-key"]',
                'req.headers["x-openbase-session"]',
                "req.headers.cookie",
              ],
              censor: "[REDACTED]",
            },
          },
  }).withTypeProvider<TypeBoxTypeProvider>();

  let ownedRedis: Redis | undefined;
  const redisClient =
    options.redis ??
    (env.REDIS_URL && env.NODE_ENV !== "test"
      ? (() => {
          const client = new Redis(env.REDIS_URL, {
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
          });
          client.on("error", (err: Error) => {
            app.log.warn({ err }, "Redis rate-limit client error");
          });
          ownedRedis = client;
          return client;
        })()
      : undefined);

  if (ownedRedis) {
    const clientToClose = ownedRedis;
    app.addHook("onClose", async () => {
      try {
        await clientToClose.quit();
      } catch {
        clientToClose.disconnect();
      }
    });
  }

  await app.register(fastifySensible);
  await app.register(fastifyHelmet);
  await app.register(fastifyCors, {
    origin: parseCorsOrigin(env.CORS_ORIGIN),
    credentials: env.CORS_ORIGIN.trim() !== "*",
  });
  await app.register(fastifyRateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    ...(redisClient ? { redis: redisClient, skipOnError: false } : {}),
  });
  await app.register(swaggerPlugin, { env });
  await app.register(rawBodyPlugin);
  await app.register(errorHandlerPlugin);
  await app.register(authPlugin, {
    env,
    getDb: () => options.db,
    ...options.auth,
  });
  await app.register(healthPlugin, {
    getDb: () => options.db,
    checkTemporal: options.checkTemporal,
  });

  const services = createAppServices(options.db, env, options.services, {
    temporalInspector: options.temporalInspector,
  });
  await app.register(v1Routes, {
    prefix: "/api/v1",
    services,
  });

  return app;
}
