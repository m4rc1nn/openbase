import {
  PROBLEM_TYPES,
  ProductStatus,
  ProductVariantKind,
} from "@openbase/contracts";
import { describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/api/client";
import { ApiProblemError, isApiProblemError } from "@/lib/api/errors";
import { getHealthReady } from "@/lib/api/health";
import { listProducts } from "@/lib/api/products";

describe("Typed API client and RFC 9457 error handling", () => {
  it("parses application/problem+json including invalidParams and correlationId", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: PROBLEM_TYPES.VALIDATION_ERROR,
          title: "Validation failed",
          status: 400,
          detail: "One or more request parameters are invalid.",
          correlationId: "corr-400",
          invalidParams: [
            { name: "status", reason: "Must be a valid OrderStatus" },
          ],
        }),
        {
          status: 400,
          headers: { "content-type": "application/problem+json" },
        },
      );

    let caught: unknown;
    try {
      await apiRequest("/v1/orders", { fetchImpl: mockFetch });
    } catch (error) {
      caught = error;
    }

    expect(isApiProblemError(caught)).toBe(true);
    if (caught instanceof ApiProblemError) {
      expect(caught.status).toBe(400);
      expect(caught.type).toBe(PROBLEM_TYPES.VALIDATION_ERROR);
      expect(caught.title).toBe("Validation failed");
      expect(caught.detail).toBe("One or more request parameters are invalid.");
      expect(caught.correlationId).toBe("corr-400");
      expect(caught.invalidParams).toEqual([
        { name: "status", reason: "Must be a valid OrderStatus" },
      ]);
    }
  });

  it("normalizes unexpected JSON and non-JSON error responses cleanly", async () => {
    const unexpectedJsonFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "Rate limit exceeded" }), {
        status: 429,
        statusText: "Too Many Requests",
        headers: {
          "content-type": "application/json",
          "x-request-id": "corr-429",
        },
      });

    await expect(
      apiRequest("/v1/orders", { fetchImpl: unexpectedJsonFetch }),
    ).rejects.toMatchObject({
      status: 429,
      detail: "Rate limit exceeded",
      correlationId: "corr-429",
    });

    const htmlErrorFetch: typeof fetch = async () =>
      new Response("<html><body>502 Bad Gateway</body></html>", {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/html" },
      });

    await expect(
      apiRequest("/v1/orders", { fetchImpl: htmlErrorFetch }),
    ).rejects.toMatchObject({
      status: 502,
      title: "Bad Gateway",
      detail: "Bad Gateway",
    });
  });

  it("handles 204 No Content and query serialization", async () => {
    let calledUrl = "";
    let calledHeaders: Headers | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      calledUrl = String(input);
      calledHeaders = new Headers(init?.headers);
      return new Response(null, { status: 204 });
    };

    const result = await apiRequest("/v1/integrations/123", {
      method: "DELETE",
      parseAs: "void",
      query: { force: true, empty: "", skip: undefined },
      idempotencyKey: "idem-delete-1",
      fetchImpl: mockFetch,
    });

    expect(result).toBeUndefined();
    expect(calledUrl).toBe("/api/proxy/v1/integrations/123?force=true");
    expect(calledHeaders?.get("idempotency-key")).toBe("idem-delete-1");
  });

  it("wraps network failures and internal timeouts as ApiProblemError while preserving caller AbortError", async () => {
    const networkFetch: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };

    await expect(
      apiRequest("/v1/orders", { fetchImpl: networkFetch }),
    ).rejects.toMatchObject({
      status: 0,
      isNetworkError: true,
    });

    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const rejectAborted = () => {
          reject(
            init?.signal?.reason ?? new DOMException("Aborted", "AbortError"),
          );
        };
        if (init?.signal?.aborted) {
          rejectAborted();
          return;
        }
        init?.signal?.addEventListener("abort", rejectAborted, { once: true });
      });

    await expect(
      apiRequest("/v1/orders", { fetchImpl: slowFetch, timeoutMs: 15 }),
    ).rejects.toMatchObject({
      status: 504,
      isTimeout: true,
    });

    const callerController = new AbortController();
    callerController.abort(new DOMException("Cancelled", "AbortError"));

    await expect(
      apiRequest("/v1/orders", {
        fetchImpl: slowFetch,
        signal: callerController.signal,
      }),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("parses both 200 and 503 readiness payloads in getHealthReady", async () => {
    const unavailableFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          status: "unavailable",
          checks: {
            database: {
              status: "error",
              latencyMs: 12,
              error: "connection refused",
            },
            temporal: { status: "ok", latencyMs: 4 },
          },
          timestamp: "2026-11-26T21:00:00.000Z",
        }),
        {
          status: 503,
          headers: { "content-type": "application/json" },
        },
      );

    const readiness = await getHealthReady(undefined, unavailableFetch);
    expect(readiness.status).toBe("unavailable");
    expect(readiness.checks.database.status).toBe("error");
    expect(readiness.checks.temporal.status).toBe("ok");
  });

  it("forwards kind query parameter in listProducts for BUNDLE and STANDARD filtering", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          data: [],
          pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    });

    vi.stubGlobal("fetch", mockFetch);
    try {
      await listProducts({
        kind: ProductVariantKind.BUNDLE,
        status: ProductStatus.ACTIVE,
      });
      await listProducts({
        kind: ProductVariantKind.STANDARD,
      });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(requestedUrls).toHaveLength(2);
    const bundleUrl = new URL(requestedUrls[0] ?? "", "http://localhost");
    expect(bundleUrl.pathname).toBe("/api/proxy/v1/products");
    expect(bundleUrl.searchParams.get("kind")).toBe("BUNDLE");
    expect(bundleUrl.searchParams.get("status")).toBe("ACTIVE");

    const standardUrl = new URL(requestedUrls[1] ?? "", "http://localhost");
    expect(standardUrl.pathname).toBe("/api/proxy/v1/products");
    expect(standardUrl.searchParams.get("kind")).toBe("STANDARD");
  });
});
