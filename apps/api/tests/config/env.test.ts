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
});
