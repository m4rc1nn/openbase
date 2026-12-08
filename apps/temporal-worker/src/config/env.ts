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
  S3_ENDPOINT: Type.Optional(Type.String()),
  S3_REGION: Type.String({ default: "us-east-1" }),
  S3_BUCKET: Type.String({ default: "openbase-storage" }),
  S3_ACCESS_KEY: Type.Optional(Type.String()),
  S3_SECRET_KEY: Type.Optional(Type.String()),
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
  const raw: Record<string, unknown> = {
    ...process.env,
    ...overrides,
  };

  if ("ORDER_SYNC_INTERVAL_MINUTES" in raw) {
    const parsed = parseOptionalInt(raw["ORDER_SYNC_INTERVAL_MINUTES"]);
    if (parsed === undefined) {
      delete raw["ORDER_SYNC_INTERVAL_MINUTES"];
    } else {
      raw["ORDER_SYNC_INTERVAL_MINUTES"] = parsed;
    }
  }
  if ("TRACKING_SYNC_INTERVAL_MINUTES" in raw) {
    const parsed = parseOptionalInt(raw["TRACKING_SYNC_INTERVAL_MINUTES"]);
    if (parsed === undefined) {
      delete raw["TRACKING_SYNC_INTERVAL_MINUTES"];
    } else {
      raw["TRACKING_SYNC_INTERVAL_MINUTES"] = parsed;
    }
  }
  if ("ORDER_SYNC_INITIAL_LOOKBACK_DAYS" in raw) {
    const parsed = parseOptionalInt(raw["ORDER_SYNC_INITIAL_LOOKBACK_DAYS"]);
    if (parsed === undefined) {
      delete raw["ORDER_SYNC_INITIAL_LOOKBACK_DAYS"];
    } else {
      raw["ORDER_SYNC_INITIAL_LOOKBACK_DAYS"] = parsed;
    }
  }

  const defaulted = Value.Default(EnvSchema, raw);
  if (!Value.Check(EnvSchema, defaulted)) {
    const errors = [...Value.Errors(EnvSchema, defaulted)];
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(errors, null, 2)}`,
    );
  }

  return defaulted;
}
