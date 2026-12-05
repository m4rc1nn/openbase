import { describe, it, expect } from "vitest";
import { loadEnv } from "../../src/config/env";

describe("API env configuration", () => {
  it("loads valid default environment values", () => {
    const env = loadEnv({
      NODE_ENV: "test",
    });

    expect(env.NODE_ENV).toBe("test");
    expect(env.PORT).toBe(4001);
    expect(env.HOST).toBe("0.0.0.0");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.TEMPORAL_ADDRESS).toBe("localhost:7233");
  });

  it("accepts custom port and host overrides", () => {
    const env = loadEnv({
      PORT: 8080,
      HOST: "127.0.0.1",
      LOG_LEVEL: "debug",
    });

    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe("127.0.0.1");
    expect(env.LOG_LEVEL).toBe("debug");
  });

  it("throws validation error for invalid log level", () => {
    expect(() =>
      loadEnv({
        LOG_LEVEL: "invalid-level",
      }),
    ).toThrow("Invalid environment configuration");
  });

  it("requires JWT_ISSUER and JWT_AUDIENCE when JWT verification key source is set", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "test",
        JWT_JWKS_URI: "https://auth.example.test/.well-known/jwks.json",
      }),
    ).toThrow("JWT_ISSUER and JWT_AUDIENCE are required");
  });

  it("rejects placeholder OPENBASE_SECRET_KEY in production", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/openbase",
        CORS_ORIGIN: "https://openbase.example.com",
        OPENBASE_SECRET_KEY:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      }),
    ).toThrow(/OPENBASE_SECRET_KEY must be set to a unique random/);
  });

  it("rejects wildcard CORS_ORIGIN in production", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/openbase",
        CORS_ORIGIN: "*",
        OPENBASE_SECRET_KEY:
          "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
      }),
    ).toThrow(/CORS_ORIGIN cannot be '\*' in production/);
  });

  it("accepts hardened production configuration", () => {
    const env = loadEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@localhost:5432/openbase",
      CORS_ORIGIN: "https://openbase.example.com",
      OPENBASE_SECRET_KEY:
        "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
    });

    expect(env.NODE_ENV).toBe("production");
    expect(env.ENABLE_SWAGGER).toBe(false);
    expect(env.CORS_ORIGIN).toBe("https://openbase.example.com");
  });
});
