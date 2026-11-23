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

export function loadEnv(): Env {
  const env = {
    ...process.env,
  };

  const cast = Value.Cast(EnvSchema, env);
  if (!Value.Check(EnvSchema, cast)) {
    const errors = [...Value.Errors(EnvSchema, cast)];
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(errors, null, 2)}`,
    );
  }

  return cast;
}
