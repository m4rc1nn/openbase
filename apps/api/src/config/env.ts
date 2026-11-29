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
  S3_ENDPOINT: Type.Optional(Type.String()),
  S3_REGION: Type.String({ default: "us-east-1" }),
  S3_BUCKET: Type.String({ default: "openbase-storage" }),
  S3_ACCESS_KEY: Type.Optional(Type.String()),
  S3_SECRET_KEY: Type.Optional(Type.String()),
  CORS_ORIGIN: Type.String({ default: "*" }),
  ENABLE_SWAGGER: Type.Boolean({ default: false }),
  RATE_LIMIT_MAX: Type.Integer({ default: 100, minimum: 1 }),
  RATE_LIMIT_WINDOW_MS: Type.Integer({ default: 60000, minimum: 1000 }),
  JWT_ISSUER: Type.Optional(Type.String({ minLength: 1 })),
  JWT_AUDIENCE: Type.Optional(Type.String({ minLength: 1 })),
  JWT_JWKS_URI: Type.Optional(Type.String({ minLength: 1 })),
  JWT_PUBLIC_KEY: Type.Optional(Type.String({ minLength: 1 })),
  JWT_ALGORITHMS: Type.String({ default: "RS256,EdDSA" }),
  ALLEGRO_CLIENT_ID: Type.Optional(Type.String({ minLength: 1 })),
  ALLEGRO_CLIENT_SECRET: Type.Optional(Type.String({ minLength: 1 })),
  ALLEGRO_REDIRECT_URI: Type.Optional(Type.String({ minLength: 1 })),
});

export type Env = Static<typeof EnvSchema>;

function parseOptionalInt(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  return Number.parseInt(value, 10);
}

function parseOptionalBool(value: string | undefined): boolean | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  return undefined;
}

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const raw: Record<string, unknown> = {
    ...process.env,
    PORT: process.env.PORT ? parseOptionalInt(process.env.PORT) : 4001,
    ...(process.env.ENABLE_SWAGGER !== undefined
      ? { ENABLE_SWAGGER: parseOptionalBool(process.env.ENABLE_SWAGGER) }
      : {}),
    ...(process.env.RATE_LIMIT_MAX !== undefined
      ? { RATE_LIMIT_MAX: parseOptionalInt(process.env.RATE_LIMIT_MAX) }
      : {}),
    ...(process.env.RATE_LIMIT_WINDOW_MS !== undefined
      ? {
          RATE_LIMIT_WINDOW_MS: parseOptionalInt(
            process.env.RATE_LIMIT_WINDOW_MS,
          ),
        }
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

  const hasJwtKeySource = Boolean(
    defaulted.JWT_JWKS_URI || defaulted.JWT_PUBLIC_KEY,
  );
  if (hasJwtKeySource && (!defaulted.JWT_ISSUER || !defaulted.JWT_AUDIENCE)) {
    throw new Error(
      "Invalid environment configuration: JWT_ISSUER and JWT_AUDIENCE are required when JWT_JWKS_URI or JWT_PUBLIC_KEY is configured.",
    );
  }

  return defaulted;
}
