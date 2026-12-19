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
  TEMPORAL_ADDRESS: Type.String({ default: "localhost:7233" }),
  TEMPORAL_NAMESPACE: Type.String({ default: "default" }),
  TEMPORAL_TASK_QUEUE: Type.String({ default: "openbase-main-queue" }),
  DATABASE_URL: Type.Optional(Type.String()),
  OPENBASE_SECRET_KEY: Type.Optional(Type.String({ minLength: 64 })),
  ORDER_SYNC_INTERVAL_MINUTES: Type.Number({
    minimum: 1,
    maximum: 1440,
    default: 5,
  }),
  TRACKING_SYNC_INTERVAL_MINUTES: Type.Number({
    minimum: 5,
    maximum: 1440,
    default: 10,
  }),
  ORDER_SYNC_INITIAL_LOOKBACK_DAYS: Type.Number({
    minimum: 1,
    maximum: 365,
    default: 30,
  }),
  ALLEGRO_CLIENT_ID: Type.Optional(Type.String({ minLength: 1 })),
  ALLEGRO_CLIENT_SECRET: Type.Optional(Type.String({ minLength: 1 })),
  WORKER_ID: Type.String({ default: "temporal-worker" }),
  OUTBOX_POLL_INTERVAL_MS: Type.Integer({ default: 1000, minimum: 100 }),
  OUTBOX_LEASE_DURATION_MS: Type.Integer({ default: 60000, minimum: 5000 }),
  OUTBOX_DISPATCH_TIMEOUT_MS: Type.Integer({ default: 30000, minimum: 1000 }),
  OUTBOX_BACKOFF_BASE_MS: Type.Integer({ default: 5000, minimum: 100 }),
  OUTBOX_BACKOFF_MAX_MS: Type.Integer({ default: 300000, minimum: 1000 }),
  OUTBOX_BATCH_SIZE: Type.Integer({ default: 50, minimum: 1, maximum: 500 }),
  OUTBOX_CONCURRENCY: Type.Integer({ default: 10, minimum: 1, maximum: 100 }),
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
});

export type Env = Static<typeof EnvSchema>;

function parseOptionalInt(value: unknown): unknown {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isInteger(parsed) ? parsed : value;
  }
  return undefined;
}

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const intKeys = [
    "ORDER_SYNC_INTERVAL_MINUTES",
    "TRACKING_SYNC_INTERVAL_MINUTES",
    "ORDER_SYNC_INITIAL_LOOKBACK_DAYS",
    "OUTBOX_POLL_INTERVAL_MS",
    "OUTBOX_LEASE_DURATION_MS",
    "OUTBOX_DISPATCH_TIMEOUT_MS",
    "OUTBOX_BACKOFF_BASE_MS",
    "OUTBOX_BACKOFF_MAX_MS",
    "OUTBOX_BATCH_SIZE",
    "OUTBOX_CONCURRENCY",
  ] as const;

  const intKeySet: ReadonlySet<string> = new Set(intKeys);
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries({ ...process.env, ...overrides })) {
    if (intKeySet.has(key)) {
      const parsed = parseOptionalInt(value);
      if (parsed !== undefined) {
        raw[key] = parsed;
      }
    } else {
      raw[key] = value;
    }
  }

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
