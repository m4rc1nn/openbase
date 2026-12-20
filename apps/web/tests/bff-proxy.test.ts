import { describe, expect, it, vi } from "vitest";
import { getBffConfig } from "@/lib/bff/config";
import { handleProxyRequest } from "@/lib/bff/proxy";

describe("BFF proxy configuration", () => {
  it("defaults OPENBASE_API_URL in development and resolves session cookie defaults", () => {
    const devConfig = getBffConfig({
      NODE_ENV: "development",
    });

    expect(devConfig.apiBaseUrl).toBe("http://localhost:4001");
    expect(devConfig.isDevelopment).toBe(true);
    expect(devConfig.sessionCookieName).toBe("openbase_session");
    expect(devConfig.cookieSecure).toBe(false);
  });

  it("enables secure cookies by default in production and strips trailing slashes", () => {
    const prodConfig = getBffConfig({
      NODE_ENV: "production",
      OPENBASE_API_URL: "http://api:4001/",
    });

    expect(prodConfig.apiBaseUrl).toBe("http://api:4001");
    expect(prodConfig.isDevelopment).toBe(false);
    expect(prodConfig.cookieSecure).toBe(true);
  });

  it("throws when OPENBASE_API_URL is missing outside development", () => {
    expect(() =>
      getBffConfig({
        NODE_ENV: "production",
      }),
    ).toThrow(/OPENBASE_API_URL/);
  });
});

describe("BFF proxy handler", () => {
  it("rejects path traversal and unsafe segments with 400 problem+json", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const request = new Request("http://localhost:3000/api/proxy/v1/orders");

    const response = await handleProxyRequest(request, ["v1", "..", "secret"], {
      env: { NODE_ENV: "development" },
      fetchImpl: fetchSpy,
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects non-allowlisted paths with 403 problem+json", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const request = new Request(
      "http://localhost:3000/api/proxy/v1/webhooks/allegro/123",
      { method: "POST" },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "webhooks", "allegro", "123"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: fetchSpy,
      },
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    const body = (await response.json()) as { type: string };
    expect(body.type).toBe("urn:problem-type:proxy-path-not-allowed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows v1/deliveries routes through the BFF proxy", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 50 },
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );
    const request = new Request(
      "http://localhost:3000/api/proxy/v1/deliveries",
      { method: "GET" },
    );

    const response = await handleProxyRequest(request, ["v1", "deliveries"], {
      env: { NODE_ENV: "development" },
      fetchImpl: fetchSpy,
    });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("allows PATCH v1/inventory/lots/:id through the BFF proxy", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ id: "lot-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const request = new Request(
      "http://localhost:3000/api/proxy/v1/inventory/lots/lot-1",
      {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ expiresAt: "2027-09-01" }),
      },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "inventory", "lots", "lot-1"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: fetchSpy,
      },
    );

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects v1/api-keys routes on the PoC BFF with 403 problem+json", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const cases: ReadonlyArray<{
      readonly method: string;
      readonly url: string;
      readonly segments: readonly string[];
    }> = [
      {
        method: "GET",
        url: "http://localhost:3000/api/proxy/v1/api-keys",
        segments: ["v1", "api-keys"],
      },
      {
        method: "POST",
        url: "http://localhost:3000/api/proxy/v1/api-keys",
        segments: ["v1", "api-keys"],
      },
      {
        method: "DELETE",
        url: "http://localhost:3000/api/proxy/v1/api-keys/key-1",
        segments: ["v1", "api-keys", "key-1"],
      },
    ];

    for (const testCase of cases) {
      const request = new Request(testCase.url, { method: testCase.method });
      const response = await handleProxyRequest(request, testCase.segments, {
        env: { NODE_ENV: "development" },
        fetchImpl: fetchSpy,
      });

      expect(response.status).toBe(403);
      expect(response.headers.get("content-type")).toContain(
        "application/problem+json",
      );
      const body = (await response.json()) as { type: string };
      expect(body.type).toBe("urn:problem-type:proxy-path-not-allowed");
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects disallowed HTTP methods on allowlisted paths with 405 and Allow header", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const request = new Request("http://localhost:3000/api/proxy/v1/orders", {
      method: "DELETE",
    });

    const response = await handleProxyRequest(request, ["v1", "orders"], {
      env: { NODE_ENV: "development" },
      fetchImpl: fetchSpy,
    });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(response.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps health and v1 paths, forwards session cookies via x-openbase-session, and never injects dev API keys", async () => {
    const capturedCalls: Array<{ url: string; headers: Headers }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      capturedCalls.push({
        url: String(input),
        headers: new Headers(init?.headers),
      });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-request-id": "upstream-corr-123",
        },
      });
    };

    const devReq = new Request(
      "http://localhost:3000/api/proxy/v1/orders?limit=25&status=NEW",
      {
        method: "GET",
        headers: {
          "x-request-id": "client-req-1",
          cookie: "openbase_session=ob_ses_test_token_123",
        },
      },
    );

    const devRes = await handleProxyRequest(devReq, ["v1", "orders"], {
      env: {
        NODE_ENV: "development",
        OPENBASE_API_URL: "http://api.internal:4001",
      },
      fetchImpl: mockFetch,
    });

    expect(devRes.status).toBe(200);
    expect(devRes.headers.get("x-request-id")).toBe("upstream-corr-123");
    expect(capturedCalls[0]?.url).toBe(
      "http://api.internal:4001/api/v1/orders?limit=25&status=NEW",
    );
    expect(capturedCalls[0]?.headers.get("x-api-key")).toBeNull();
    expect(capturedCalls[0]?.headers.get("x-openbase-session")).toBe(
      "ob_ses_test_token_123",
    );
    expect(capturedCalls[0]?.headers.get("x-request-id")).toBe("client-req-1");

    const prodReq = new Request(
      "http://localhost:3000/api/proxy/health/ready",
      {
        method: "GET",
      },
    );

    const prodRes = await handleProxyRequest(prodReq, ["health", "ready"], {
      env: {
        NODE_ENV: "production",
        OPENBASE_API_URL: "http://api.internal:4001",
      },
      fetchImpl: mockFetch,
    });

    expect(prodRes.status).toBe(200);
    expect(capturedCalls[1]?.url).toBe("http://api.internal:4001/health/ready");
    expect(capturedCalls[1]?.headers.get("x-api-key")).toBeNull();
    expect(capturedCalls[1]?.headers.get("x-openbase-session")).toBeNull();
  });

  it("blocks cross-origin cookie-authenticated mutations with 403 CSRF problem+json", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const request = new Request("http://localhost:3000/api/proxy/v1/users", {
      method: "POST",
      headers: {
        cookie: "openbase_session=ob_ses_test_token",
        origin: "https://attacker.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "evil@example.com", role: "admin" }),
    });

    const response = await handleProxyRequest(request, ["v1", "users"], {
      env: { NODE_ENV: "development" },
      fetchImpl: fetchSpy,
    });

    expect(response.status).toBe(403);
    const body = (await response.json()) as { type: string };
    expect(body.type).toBe("urn:problem-type:csrf-validation-failed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("preserves explicit caller authorization and idempotency-key headers", async () => {
    let forwardedHeaders: Headers | undefined;
    const mockFetch: typeof fetch = async (_input, init) => {
      forwardedHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ status: "PENDING" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      });
    };

    const request = new Request(
      "http://localhost:3000/api/proxy/v1/shipments",
      {
        method: "POST",
        headers: {
          authorization: "Bearer custom-jwt-token",
          "content-type": "application/json",
          "idempotency-key": "idem-key-001",
        },
        body: JSON.stringify({ orderId: "order-1" }),
      },
    );

    const response = await handleProxyRequest(request, ["v1", "shipments"], {
      env: {
        NODE_ENV: "development",
      },
      fetchImpl: mockFetch,
    });

    expect(response.status).toBe(202);
    expect(forwardedHeaders?.get("authorization")).toBe(
      "Bearer custom-jwt-token",
    );
    expect(forwardedHeaders?.get("x-api-key")).toBeNull();
    expect(forwardedHeaders?.get("idempotency-key")).toBe("idem-key-001");
  });

  it("allowlists POST /v1/shipments/labels/batch for 100x150 mm batch PDF printing", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toContain("/api/v1/shipments/labels/batch");
      expect(init?.method).toBe("POST");
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    };

    const request = new Request(
      "http://localhost:3000/api/proxy/v1/shipments/labels/batch?disposition=inline",
      {
        method: "POST",
        headers: {
          authorization: "Bearer custom-jwt-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderIds: ["order-1", "order-2"] }),
      },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "shipments", "labels", "batch"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: mockFetch,
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
  });

  it("streams binary waybill label responses and preserves download headers", async () => {
    const chunk1 = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const chunk2 = new Uint8Array([0x2d, 0x31, 0x2e, 0x37]); // -1.7

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk1);
        controller.enqueue(chunk2);
        controller.close();
      },
    });

    const mockFetch: typeof fetch = async () =>
      new Response(stream, {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-disposition": 'attachment; filename="label-ord-1.pdf"',
          "content-length": "8",
          "x-content-type-options": "nosniff",
        },
      });

    const request = new Request(
      "http://localhost:3000/api/proxy/v1/shipments/ord-1/label",
      { method: "GET" },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "shipments", "ord-1", "label"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: mockFetch,
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="label-ord-1.pdf"',
    );
    expect(response.headers.get("content-length")).toBe("8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes)).toBe("%PDF-1.7");
  });

  it("returns 204 responses without a body", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, { status: 204 });

    const request = new Request(
      "http://localhost:3000/api/proxy/v1/integrations/int-1",
      { method: "DELETE" },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "integrations", "int-1"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: mockFetch,
      },
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  it("maps upstream network errors to 502 and timeouts to 504 problem+json", async () => {
    const networkFetch: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };

    const timeoutFetch: typeof fetch = async () => {
      throw new DOMException("Timed out", "TimeoutError");
    };

    const req = new Request("http://localhost:3000/api/proxy/health/live");

    const res502 = await handleProxyRequest(req, ["health", "live"], {
      env: { NODE_ENV: "development" },
      fetchImpl: networkFetch,
    });
    expect(res502.status).toBe(502);
    expect(res502.headers.get("content-type")).toContain(
      "application/problem+json",
    );

    const res504 = await handleProxyRequest(req, ["health", "live"], {
      env: { NODE_ENV: "development" },
      fetchImpl: timeoutFetch,
    });
    expect(res504.status).toBe(504);
    expect(res504.headers.get("content-type")).toContain(
      "application/problem+json",
    );
  });

  it("allows GET v1/integrations/summaries for operational roles without integrations:read", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const request = new Request(
      "http://localhost:3000/api/proxy/v1/integrations/summaries",
      { method: "GET" },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "integrations", "summaries"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: mockFetch,
      },
    );

    expect(response.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0]?.[0])).toContain(
      "/api/v1/integrations/summaries",
    );
  });

  it("allowlists WzA delivery-proposals, cancel, protocol, pickup-proposals, and pickups routes and forwards batch label headers", async () => {
    const routes: Array<{
      method: string;
      segments: string[];
      expectedPath: string;
    }> = [
      {
        method: "GET",
        segments: ["v1", "orders", "ord-1", "wza", "delivery-proposals"],
        expectedPath: "/api/v1/orders/ord-1/wza/delivery-proposals",
      },
      {
        method: "POST",
        segments: ["v1", "shipments", "ord-1", "cancel"],
        expectedPath: "/api/v1/shipments/ord-1/cancel",
      },
      {
        method: "POST",
        segments: ["v1", "shipments", "wza", "protocol"],
        expectedPath: "/api/v1/shipments/wza/protocol",
      },
      {
        method: "POST",
        segments: ["v1", "shipments", "wza", "pickup-proposals"],
        expectedPath: "/api/v1/shipments/wza/pickup-proposals",
      },
      {
        method: "POST",
        segments: ["v1", "shipments", "wza", "pickups"],
        expectedPath: "/api/v1/shipments/wza/pickups",
      },
    ];

    for (const route of routes) {
      const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-openbase-labels-count": "3",
            "x-openbase-labels-skipped": "1",
          },
        }),
      );

      const request = new Request(
        `http://localhost:3000/api/proxy/${route.segments.join("/")}`,
        {
          method: route.method,
          ...(route.method === "POST"
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ orderIds: ["ord-1"] }),
              }
            : {}),
        },
      );

      const response = await handleProxyRequest(request, route.segments, {
        env: { NODE_ENV: "development" },
        fetchImpl: mockFetch,
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("x-openbase-labels-count")).toBe("3");
      expect(response.headers.get("x-openbase-labels-skipped")).toBe("1");
      expect(String(mockFetch.mock.calls[0]?.[0])).toContain(
        route.expectedPath,
      );
    }
  });

  it("rejects oversized proxy request bodies with 413 Payload Too Large", async () => {
    const oversized = new Uint8Array(2 * 1024 * 1024 + 10);
    const request = new Request(
      "http://localhost:3000/api/proxy/v1/shipments/wza/protocol",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(oversized.byteLength),
        },
        body: oversized,
      },
    );

    const response = await handleProxyRequest(
      request,
      ["v1", "shipments", "wza", "protocol"],
      {
        env: { NODE_ENV: "development" },
        fetchImpl: vi.fn<typeof fetch>(),
      },
    );

    expect(response.status).toBe(413);
  });
});
