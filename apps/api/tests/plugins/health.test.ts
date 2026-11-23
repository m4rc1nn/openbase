import { describe, it, expect, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadEnv } from "../../src/config/env";
import type { DbClient } from "@openbase/database";

describe("health plugin", () => {
  const env = loadEnv({ NODE_ENV: "test" });

  it("responds 200 OK on /health/live without external dependencies", async () => {
    const app = await buildApp({ env });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("ok");
    expect(typeof body.timestamp).toBe("string");
  });

  it("responds 200 ready on /health/ready when database is healthy", async () => {
    const mockDb = {
      execute: vi.fn().mockResolvedValue([]),
    } as unknown as DbClient;

    const app = await buildApp({
      env,
      db: mockDb,
      checkTemporal: vi.fn().mockResolvedValue(true),
    });

    const response = await app.inject({
      method: "GET",
      url: "/health/ready",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("ready");
    expect(body.checks.database.status).toBe("ok");
    expect(typeof body.checks.database.latencyMs).toBe("number");
    expect(body.checks.temporal.status).toBe("ok");
  });

  it("responds 503 unavailable on /health/ready when database fails", async () => {
    const mockDb = {
      execute: vi.fn().mockRejectedValue(new Error("Connection refused")),
    } as unknown as DbClient;

    const app = await buildApp({
      env,
      db: mockDb,
    });

    const response = await app.inject({
      method: "GET",
      url: "/health/ready",
    });

    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body.status).toBe("unavailable");
    expect(body.checks.database.status).toBe("error");
    expect(body.checks.database.error).toBe("Connection refused");
  });

  it("responds 200 degraded on /health/ready when Temporal is unavailable but database is healthy", async () => {
    const mockDb = {
      execute: vi.fn().mockResolvedValue([]),
    } as unknown as DbClient;

    const app = await buildApp({
      env,
      db: mockDb,
      checkTemporal: vi
        .fn()
        .mockRejectedValue(new Error("Temporal cluster unreachable")),
    });

    const response = await app.inject({
      method: "GET",
      url: "/health/ready",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("degraded");
    expect(body.checks.database.status).toBe("ok");
    expect(body.checks.temporal.status).toBe("error");
  });
});
