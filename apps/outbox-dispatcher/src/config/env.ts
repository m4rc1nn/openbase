import { hostname } from "node:os";
import { Type, type Static } from "@sinclair/typebox";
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
  LOG_LEVEL: Type.Union(
    [
      Type.Literal("trace"),
      Type.Literal("debug"),
      Type.Literal("info"),
      Type.Literal("warn"),
      Type.Literal("error"),
      Type.Literal("fatal"),
    ],
    { default: "info" },
  ),
  DATABASE_URL: Type.Optional(Type.String()),
  TEMPORAL_ADDRESS: Type.String({ default: "localhost:7233" }),
  TEMPORAL_NAMESPACE: Type.String({ default: "default" }),
  TEMPORAL_TASK_QUEUE: Type.String({ default: "openbase-main-queue" }),
  OUTBOX_POLL_INTERVAL_MS: Type.Integer({ default: 1000, minimum: 100 }),
  OUTBOX_LEASE_DURATION_MS: Type.Integer({ default: 60000, minimum: 5000 }),
  OUTBOX_DISPATCH_TIMEOUT_MS: Type.Integer({ default: 30000, minimum: 1000 }),
  OUTBOX_BACKOFF_BASE_MS: Type.Integer({ default: 5000, minimum: 100 }),
  OUTBOX_BACKOFF_MAX_MS: Type.Integer({ default: 300000, minimum: 1000 }),
  OUTBOX_BATCH_SIZE: Type.Integer({ default: 50, minimum: 1, maximum: 500 }),
  OUTBOX_CONCURRENCY: Type.Integer({ default: 10, minimum: 1, maximum: 100 }),
  WORKER_ID: Type.String({ default: `${hostname()}-${process.pid}` }),
});

export type Env = Static<typeof EnvSchema>;

function parseOptionalInt(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  return Number.parseInt(value, 10);
}

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const raw: Record<string, unknown> = {
    ...process.env,
    ...(process.env.OUTBOX_POLL_INTERVAL_MS !== undefined
      ? {
          OUTBOX_POLL_INTERVAL_MS: parseOptionalInt(
            process.env.OUTBOX_POLL_INTERVAL_MS,
          ),
        }
      : {}),
    ...(process.env.OUTBOX_LEASE_DURATION_MS !== undefined
      ? {
          OUTBOX_LEASE_DURATION_MS: parseOptionalInt(
            process.env.OUTBOX_LEASE_DURATION_MS,
          ),
        }
      : {}),
    ...(process.env.OUTBOX_DISPATCH_TIMEOUT_MS !== undefined
      ? {
          OUTBOX_DISPATCH_TIMEOUT_MS: parseOptionalInt(
            process.env.OUTBOX_DISPATCH_TIMEOUT_MS,
          ),
        }
      : {}),
    ...(process.env.OUTBOX_BACKOFF_BASE_MS !== undefined
      ? {
          OUTBOX_BACKOFF_BASE_MS: parseOptionalInt(
            process.env.OUTBOX_BACKOFF_BASE_MS,
          ),
        }
      : {}),
    ...(process.env.OUTBOX_BACKOFF_MAX_MS !== undefined
      ? {
          OUTBOX_BACKOFF_MAX_MS: parseOptionalInt(
            process.env.OUTBOX_BACKOFF_MAX_MS,
          ),
        }
      : {}),
    ...(process.env.OUTBOX_BATCH_SIZE !== undefined
      ? { OUTBOX_BATCH_SIZE: parseOptionalInt(process.env.OUTBOX_BATCH_SIZE) }
      : {}),
    ...(process.env.OUTBOX_CONCURRENCY !== undefined
      ? { OUTBOX_CONCURRENCY: parseOptionalInt(process.env.OUTBOX_CONCURRENCY) }
      : {}),
    ...overrides,
  };

  const defaulted = Value.Default(EnvSchema, raw);

  if (!Value.Check(EnvSchema, defaulted)) {
    const errors = [...Value.Errors(EnvSchema, defaulted)];
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(errors, null, 2)}`,
    );
  }

  if (
    defaulted.OUTBOX_DISPATCH_TIMEOUT_MS >= defaulted.OUTBOX_LEASE_DURATION_MS
  ) {
    throw new Error(
      "Invalid environment configuration: OUTBOX_DISPATCH_TIMEOUT_MS must be strictly less than OUTBOX_LEASE_DURATION_MS.",
    );
  }

  if (defaulted.OUTBOX_BACKOFF_BASE_MS > defaulted.OUTBOX_BACKOFF_MAX_MS) {
    throw new Error(
      "Invalid environment configuration: OUTBOX_BACKOFF_BASE_MS must be less than or equal to OUTBOX_BACKOFF_MAX_MS.",
    );
  }

  return defaulted;
}
