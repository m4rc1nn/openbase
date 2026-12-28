import { describe, expect, it } from "vitest";
import {
  IntegrationApiError,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
  IntegrationError,
  IntegrationNotFoundError,
  IntegrationRateLimitError,
  IntegrationValidationError,
  throwIfIntegrationErrorResponse,
} from "../src/errors";

describe("Integration error hierarchy", () => {
  it("resolves HTTP statuses to typed IntegrationError subclasses", async () => {
    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "fetch",
        response: new Response("ok", { status: 200 }),
      }),
    ).resolves.toBeUndefined();

    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "auth",
        response: new Response("bad token", {
          status: 401,
          statusText: "Unauthorized",
        }),
      }),
    ).rejects.toBeInstanceOf(IntegrationAuthenticationError);

    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "scope",
        response: new Response("forbidden", {
          status: 403,
          statusText: "Forbidden",
        }),
      }),
    ).rejects.toBeInstanceOf(IntegrationAuthorizationError);

    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "get",
        response: new Response("missing", {
          status: 404,
          statusText: "Not Found",
        }),
      }),
    ).rejects.toBeInstanceOf(IntegrationNotFoundError);

    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "label",
        response: new Response("expired", { status: 410, statusText: "Gone" }),
      }),
    ).rejects.toMatchObject({ status: 410, retryable: false });

    await expect(
      throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "create",
        response: new Response("invalid", {
          status: 422,
          statusText: "Unprocessable Entity",
        }),
      }),
    ).rejects.toBeInstanceOf(IntegrationValidationError);

    try {
      await throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "poll",
        response: new Response("slow down", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { "retry-after": "3" },
        }),
      });
      expect.unreachable("Expected IntegrationRateLimitError");
    } catch (err) {
      expect(err).toBeInstanceOf(IntegrationRateLimitError);
      expect(err).toBeInstanceOf(IntegrationError);
      expect(err).toMatchObject({
        provider: "TEST",
        operation: "poll",
        status: 429,
        retryable: true,
        retryAfterMs: 3000,
      });
    }

    try {
      await throwIfIntegrationErrorResponse({
        provider: "TEST",
        operation: "sync",
        response: new Response("boom", {
          status: 503,
          statusText: "Service Unavailable",
        }),
      });
      expect.unreachable("Expected IntegrationApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(IntegrationApiError);
      expect(err).toMatchObject({
        provider: "TEST",
        status: 503,
        retryable: true,
      });
    }
  });
});
