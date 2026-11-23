# 07 - Fastify Microservice Architecture

## 1. Directory Structure Standards

Every microservice in `apps/<service-name>` must strictly follow this structure:

```
apps/<service-name>/
├── Dockerfile                   # Multi-stage production build (Turborepo + pnpm)
├── package.json                 # Workspace dependencies and build scripts
├── tsconfig.json                # Extends @openbase/typescript-config/base.json
└── src/
    ├── index.ts                 # Service bootstrap and process lifecycle (graceful shutdown)
    ├── app.ts                   # Fastify instance builder and plugin registrations
    ├── config/                  # Environment variable schema and parsing
    │   └── env.ts
    ├── plugins/                 # Fastify plugins (sensible, cors, swagger, auth, tracing)
    │   ├── errors.ts            # Global RFC 7807 problem details handler
    │   ├── health.ts            # /healthz and /readyz probes
    │   └── telemetry.ts         # Pino logger and OpenTelemetry context propagation
    ├── routes/                  # Versioned API routes grouped by domain entity
    │   ├── v1/
    │   │   ├── routes.ts
    │   │   └── handlers.ts
    └── services/                # Business logic and external clients (isolated from HTTP)
```

---

## 2. Configuration and Environment Validation (`src/config/env.ts`)

Never access `process.env` directly inside handlers. Validate all configuration on startup using TypeBox:

```typescript
import { Type, Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

export const EnvSchema = Type.Object({
  NODE_ENV: Type.Union(
    [
      Type.Literal("development"),
      Type.Literal("test"),
      Type.Literal("production"),
    ],
    { default: "development" },
  ),
  PORT: Type.Integer({ default: 4001 }),
  HOST: Type.String({ default: "0.0.0.0" }),
  LOG_LEVEL: Type.Union(
    [
      Type.Literal("trace"),
      Type.Literal("debug"),
      Type.Literal("info"),
      Type.Literal("warn"),
      Type.Literal("error"),
    ],
    { default: "info" },
  ),
  DATABASE_URL: Type.String({ format: "uri" }),
  TEMPORAL_ADDRESS: Type.String({ default: "localhost:7233" }),
});

export type Env = Static<typeof EnvSchema>;

export function loadEnv(): Env {
  const env = {
    ...process.env,
    PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 4001,
  };

  if (!Value.Check(EnvSchema, env)) {
    const errors = [...Value.Errors(EnvSchema, env)];
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(errors, null, 2)}`,
    );
  }

  return Value.Cast(EnvSchema, env);
}
```

---

## 3. Fastify Instance Builder (`src/app.ts`)

```typescript
import Fastify, { FastifyInstance } from "fastify";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import sensible from "@fastify/sensible";
import cors from "@fastify/cors";
import { Env } from "./config/env";
import { errorHandlerPlugin } from "./plugins/errors";
import { healthPlugin } from "./plugins/health";

export async function buildApp(env: Env): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV !== "production"
          ? {
              target: "pino-pretty",
              options: {
                colorize: true,
                translateTime: "HH:MM:ss Z",
                ignore: "pid,hostname",
              },
            }
          : undefined,
      serializers: {
        req(req) {
          return {
            method: req.method,
            url: req.url,
            hostname: req.hostname,
            remoteAddress: req.ip,
            requestId: req.id,
          };
        },
      },
    },
    disableRequestLogging: false,
    requestIdHeader: "x-request-id",
  }).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(sensible);
  await app.register(cors, { origin: true, credentials: true });
  await app.register(errorHandlerPlugin);
  await app.register(healthPlugin);

  return app;
}
```

---

## 4. RFC 7807 Problem Details Global Error Handler (`src/plugins/errors.ts`)

All API error responses must adhere to the RFC 7807 Problem Details standard:

```typescript
import { FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  invalidParams?: Array<{ name: string; reason: string }>;
}

export class DomainError extends Error {
  constructor(
    public readonly title: string,
    public readonly statusCode: number,
    public readonly detail?: string,
    public readonly code: string = "DOMAIN_ERROR",
  ) {
    super(detail || title);
  }
}

const errorPlugin: FastifyPluginAsync = async (fastify) => {
  fastify.setErrorHandler((error, request, reply) => {
    request.log.error(
      { err: error, reqId: request.id },
      "Request failed with error",
    );

    if (error.validation) {
      const problem: ProblemDetails = {
        type: "https://openbase.org/errors/validation",
        title: "Validation Failed",
        status: 400,
        detail: "One or more request parameters failed validation",
        instance: request.url,
        invalidParams: error.validation.map((v) => ({
          name: v.instancePath || v.params.missingProperty || "unknown",
          reason: v.message || "Invalid value",
        })),
      };
      return reply.status(400).type("application/problem+json").send(problem);
    }

    if (error instanceof DomainError) {
      const problem: ProblemDetails = {
        type: `https://openbase.org/errors/${error.code.toLowerCase()}`,
        title: error.title,
        status: error.statusCode,
        detail: error.detail,
        instance: request.url,
      };
      return reply
        .status(error.statusCode)
        .type("application/problem+json")
        .send(problem);
    }

    const fallback: ProblemDetails = {
      type: "https://openbase.org/errors/internal",
      title: "Internal Server Error",
      status: 500,
      detail:
        fastify.log.level === "debug" || fastify.log.level === "trace"
          ? error.message
          : "An unexpected error occurred",
      instance: request.url,
    };
    return reply.status(500).type("application/problem+json").send(fallback);
  });
};

export const errorHandlerPlugin = fp(errorPlugin, { name: "errorHandler" });
```

---

## 5. Health Probes (`src/plugins/health.ts`)

```typescript
import { FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";

const health: FastifyPluginAsync = async (fastify) => {
  fastify.get("/healthz", async () => ({
    status: "healthy",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  }));

  fastify.get("/readyz", async (_req, reply) => {
    const isDbConnected = true;

    if (!isDbConnected) {
      return reply
        .status(503)
        .send({ status: "not_ready", reason: "Database unavailable" });
    }

    return { status: "ready", timestamp: new Date().toISOString() };
  });
};

export const healthPlugin = fp(health, { name: "healthProbes" });
```

---

## 6. Process Bootstrap and Graceful Shutdown (`src/index.ts`)

```typescript
import closeWithGrace from "close-with-grace";
import { loadEnv } from "./config/env";
import { buildApp } from "./app";

async function main() {
  const env = loadEnv();
  const app = await buildApp(env);

  closeWithGrace({ delay: 5000 }, async ({ signal, err }) => {
    if (err) {
      app.log.error({ err }, "Process terminating due to unhandled error");
    }
    app.log.info({ signal }, "Shutting down Fastify server gracefully...");
    await app.close();
    app.log.info("Server closed successfully");
  });

  try {
    await app.listen({ port: env.PORT, host: env.HOST });
    app.log.info(`Microservice running at http://${env.HOST}:${env.PORT}`);
  } catch (err) {
    app.log.fatal({ err }, "Failed to start microservice");
    process.exit(1);
  }
}

main();
```
