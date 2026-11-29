import { describe, it, expect } from "vitest";
import { Type } from "@sinclair/typebox";
import { buildApp } from "../../src/app";
import { loadEnv } from "../../src/config/env";
import {
  createProblemDetails,
  PROBLEM_TYPES,
} from "../../src/lib/errors/problem-details";

describe("error handling and RFC 9457 Problem Details", () => {
  const env = loadEnv({ NODE_ENV: "test" });

  it("formats 404 Not Found as RFC 9457 Problem Details", async () => {
    const app = await buildApp({ env });

    const response = await app.inject({
      method: "GET",
      url: "/non-existent-route",
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );

    const body = response.json();
    expect(body.type).toBe(PROBLEM_TYPES.NOT_FOUND);
    expect(body.title).toBe("Not Found");
    expect(body.status).toBe(404);
    expect(body.detail).toContain("/non-existent-route");
    expect(body.instance).toBe("/non-existent-route");
    expect(body.correlationId).toBeDefined();
  });

  it("formats schema validation errors with structured invalidParams", async () => {
    const app = await buildApp({ env });

    app.post(
      "/test/validate",
      {
        schema: {
          body: Type.Object({
            name: Type.String({ minLength: 2 }),
            email: Type.String({ format: "email" }),
          }),
        },
      },
      async () => ({ success: true }),
    );

    const response = await app.inject({
      method: "POST",
      url: "/test/validate",
      payload: {
        name: "a",
        email: "not-an-email",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );

    const body = response.json();
    expect(body.type).toBe(PROBLEM_TYPES.VALIDATION_ERROR);
    expect(body.title).toBe("Validation Failed");
    expect(body.status).toBe(400);
    expect(Array.isArray(body.invalidParams)).toBe(true);
    expect(body.invalidParams.length).toBeGreaterThan(0);
    expect(body.correlationId).toBeDefined();
  });

  it("formats unhandled server exceptions as 500 Problem Details", async () => {
    const app = await buildApp({ env });

    app.get("/test/boom", async () => {
      throw new Error("Simulated database failure");
    });

    const response = await app.inject({
      method: "GET",
      url: "/test/boom",
    });

    expect(response.statusCode).toBe(500);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );

    const body = response.json();
    expect(body.type).toBe(PROBLEM_TYPES.INTERNAL_SERVER_ERROR);
    expect(body.title).toBe("Internal Server Error");
    expect(body.status).toBe(500);
    expect(body.detail).not.toContain("Simulated database failure");
    expect(body.correlationId).toBeDefined();
  });

  it("maps HTTP status codes to matching RFC 9457 problem types when type is omitted", () => {
    expect(
      createProblemDetails({ status: 404, title: "Missing", detail: "Nope" })
        .type,
    ).toBe(PROBLEM_TYPES.NOT_FOUND);
    expect(
      createProblemDetails({ status: 409, title: "Conflict", detail: "Dup" })
        .type,
    ).toBe(PROBLEM_TYPES.CONFLICT);
    expect(
      createProblemDetails({
        status: 429,
        title: "Too Many Requests",
        detail: "Slow down",
      }).type,
    ).toBe(PROBLEM_TYPES.TOO_MANY_REQUESTS);
  });
});
