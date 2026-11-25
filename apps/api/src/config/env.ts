import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import dotenv from "dotenv";

dotenv.config();

export const EnvSchema = Type.Object({
  NODE_ENV: Type.Union(
    [
      Type.Literal("development"),
      Type.Literal("test"),
      Type.Literal("production"),
    ],
    { default: "development" },
  ),
  PORT: Type.Integer({ default: 4001, minimum: 1, maximum: 65535 }),
  HOST: Type.String({ default: "0.0.0.0" }),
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
  OPENBASE_SECRET_KEY: Type.Optional(Type.String({ minLength: 64 })),
  TEMPORAL_ADDRESS: Type.String({ default: "localhost:7233" }),
  TEMPORAL_NAMESPACE: Type.String({ default: "default" }),
  CORS_ORIGIN: Type.String({ default: "*" }),
  JWT_ISSUER: Type.Optional(Type.String()),
  JWT_AUDIENCE: Type.Optional(Type.String()),
  JWT_JWKS_URI: Type.Optional(Type.String()),
  JWT_PUBLIC_KEY: Type.Optional(Type.String()),
  JWT_ALGORITHMS: Type.String({ default: "RS256,EdDSA" }),
});

export type Env = Static<typeof EnvSchema>;

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const raw = {
    ...process.env,
    PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 4001,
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
