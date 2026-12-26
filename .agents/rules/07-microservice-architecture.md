# 07 - Fastify Microservice Architecture

## 1. Directory Structure Standards

Every microservice in `apps/<service-name>` must strictly follow this structure:

```
apps/<service-name>/
├── Dockerfile                   # Multi-stage production build (Turborepo + pnpm)
├── package.json                 # Workspace dependencies and build scripts
├── tsconfig.json                # Extends @repo/typescript-config/base.json
└── src/
    ├── index.ts                 # Service bootstrap and process lifecycle (graceful shutdown)
    ├── app.ts                   # Fastify instance builder and plugin registrations
    ├── config/                  # Environment variable schema and parsing
    │   └── env.ts
    ├── plugins/                 # Fastify plugins (sensible, helmet, cors, rate-limit, auth, raw-body)
    │   ├── auth.ts              # Opaque DB sessions, external JWT (RS256/EdDSA), & API key auth normalized to request.auth
    │   ├── errors.ts            # Global RFC 9457 problem details handler
    │   ├── health.ts            # /health/live and /health/ready probes
    │   └── raw-body.ts          # Raw request buffer preservation for webhook HMAC verification
    ├── routes/                  # Versioned API routes grouped by domain entity
    │   └── v1/
    │       ├── orders.routes.ts
    │       ├── shipments.routes.ts
    │       └── ...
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

## 4. RFC 9457 Problem Details Global Error Handler (`src/plugins/errors.ts`)

All API error responses must adhere to the RFC 9457 Problem Details standard (`application/problem+json`) with URN problem types (`urn:problem-type:<slug>`) and request `correlationId`.

### Generic Plugin-Driven Integration & Courier Endpoints

- `GET /api/v1/integrations/providers` — returns registered `ProviderManifest[]` driving declarative UI forms.
- `GET /api/v1/integrations/providers/:provider/oauth/config` — reports server OAuth readiness.
- `POST /api/v1/integrations/providers/:provider/oauth/start` — mints AES-256-GCM CSRF state and returns provider `authorizeUrl`.
- `POST /api/v1/integrations/providers/:provider/oauth/exchange` — atomically consumes nonce in `oauth_nonces`, exchanges code, and persists encrypted credentials.
- `GET /api/v1/orders/:orderId/delivery-proposals` — delegates to `plugin.courierExtras.getDeliveryProposals`.
- `POST /api/v1/shipments/{protocol,pickup-proposals,pickups}` — delegates to registered `plugin.courierExtras` capabilities.
- Only `apps/api/src/services/index.ts` imports `@openbase/integration-*` packages to register plugins; service modules stay provider-agnostic.
- Large services (`deliveries`, `products`, `orders`, `marketplace-offers/pairing`) are organized as thin facade files delegating to cohesive submodules under `src/services/<domain>/`.

## 5. Security Middleware & Probes

- Register `@fastify/helmet`, `@fastify/cors`, and `@fastify/rate-limit` (with strict per-route limits on `/api/v1/setup/complete`, `/api/v1/auth/login`, `/api/v1/auth/reset-password`, and `/api/v1/auth/password`) in `src/app.ts`.
- Configure `trustProxy: env.TRUST_PROXY` and production fail-closed checks in `src/config/env.ts` (rejecting placeholder `OPENBASE_SECRET_KEY`, wildcard `CORS_ORIGIN=*`, or missing `DATABASE_URL`).
- Configure Pino `redact` for `req.headers.authorization`, `req.headers["x-api-key"]`, `req.headers["x-openbase-session"]`, and `req.headers.cookie`.
- Call `fastify.decorateRequest("auth", undefined)` and `fastify.decorateRequest("sessionContext", undefined)` when registering the auth plugin.
- Expose autonomous `/health/live` (no external dependency checks) and multi-dependency `/health/ready` (database required for `200`, Temporal failure degrades to `status: "degraded"`, internal error messages logged server-side and never returned publicly).
- Call `dotenv.config()` only in `src/index.ts` (never as a top-level side effect in `src/config/env.ts`).
- On graceful shutdown (`close-with-grace`), close `await app.close()`, `await temporalInspector.close()`, and `await db.close()`.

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
