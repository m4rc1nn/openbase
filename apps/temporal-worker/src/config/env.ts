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

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const raw = {
    ...process.env,
    ...overrides,
  };

  const defaulted = Value.Default(EnvSchema, raw);
  if (!Value.Check(EnvSchema, defaulted)) {
    const errors = [...Value.Errors(EnvSchema, defaulted)];
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(errors, null, 2)}`,
    );
  }

  return defaulted;
}
