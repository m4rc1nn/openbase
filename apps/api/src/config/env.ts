import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const KNOWN_PLACEHOLDER_SECRET_KEYS = new Set([
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "0000000000000000000000000000000000000000000000000000000000000000",
]);

export const DEFAULT_SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const DEFAULT_SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
  REDIS_URL: Type.Optional(Type.String({ minLength: 1 })),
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
  TRUST_PROXY: Type.Boolean({ default: false }),
  RATE_LIMIT_MAX: Type.Integer({ default: 100, minimum: 1 }),
  RATE_LIMIT_WINDOW_MS: Type.Integer({ default: 60000, minimum: 1000 }),
  SESSION_COOKIE_NAME: Type.String({
    default: "openbase_session",
    minLength: 1,
  }),
  SESSION_IDLE_TTL_MS: Type.Integer({
    default: DEFAULT_SESSION_IDLE_TTL_MS,
    minimum: 60_000,
  }),
  SESSION_ABSOLUTE_TTL_MS: Type.Integer({
    default: DEFAULT_SESSION_ABSOLUTE_TTL_MS,
    minimum: 300_000,
  }),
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

function isPlaceholderSecretKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (KNOWN_PLACEHOLDER_SECRET_KEYS.has(normalized)) {
    return true;
  }
  return /^(.)\1+$/.test(normalized);
}

export function loadEnv(overrides: Record<string, unknown> = {}): Env {
  const raw: Record<string, unknown> = {
    ...process.env,
    PORT: process.env.PORT ? parseOptionalInt(process.env.PORT) : 4001,
    ...(process.env.ENABLE_SWAGGER !== undefined
      ? { ENABLE_SWAGGER: parseOptionalBool(process.env.ENABLE_SWAGGER) }
      : {}),
    ...(process.env.TRUST_PROXY !== undefined
      ? { TRUST_PROXY: parseOptionalBool(process.env.TRUST_PROXY) }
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
    ...(process.env.SESSION_IDLE_TTL_MS !== undefined
      ? {
          SESSION_IDLE_TTL_MS: parseOptionalInt(
            process.env.SESSION_IDLE_TTL_MS,
          ),
        }
      : {}),
    ...(process.env.SESSION_ABSOLUTE_TTL_MS !== undefined
      ? {
          SESSION_ABSOLUTE_TTL_MS: parseOptionalInt(
            process.env.SESSION_ABSOLUTE_TTL_MS,
          ),
        }
      : {}),
    ...overrides,
  };

  if (raw.REDIS_URL === "") {
    delete raw.REDIS_URL;
  }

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

  if (defaulted.NODE_ENV === "production") {
    if (!defaulted.DATABASE_URL || defaulted.DATABASE_URL.trim().length === 0) {
      throw new Error(
        "Invalid environment configuration: DATABASE_URL is required in production.",
      );
    }

    if (
      !defaulted.OPENBASE_SECRET_KEY ||
      isPlaceholderSecretKey(defaulted.OPENBASE_SECRET_KEY)
    ) {
      throw new Error(
        "Invalid environment configuration: OPENBASE_SECRET_KEY must be set to a unique random 64+ hex secret in production.",
      );
    }

    if (defaulted.CORS_ORIGIN.trim() === "*") {
      throw new Error(
        "Invalid environment configuration: CORS_ORIGIN cannot be '*' in production. Configure an explicit origin allowlist.",
      );
    }
  }

  return defaulted;
}
