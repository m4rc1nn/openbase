import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { SchemaValidationError } from "@openbase/integrations-core";
import {
  ErliApiError,
  ErliAuthenticationError,
  ErliAuthorizationError,
  ErliMarketplaceAdapter,
} from "../src/index";

function loadFixture<T>(name: string): T {
  const path = resolve(import.meta.dirname, "fixtures", name);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const BASE_CREDS = {
  apiKey: "erli-secret-key",
  accountId: "11111111-1111-4111-8111-111111111111",
  integrationId: "22222222-2222-4222-8222-222222222222",
};

describe("ErliMarketplaceAdapter", () => {
  it("fetches and maps prepaid PL and COD DE orders from recorded fixtures", async () => {
    const ordersFixture = loadFixture<unknown[]>("orders-search.json");
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      expect(url).toBe("https://erli.pl/svc/shop-api/orders/_search");
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer erli-secret-key");
      expect(headers.get("User-Agent")).toContain("OpenBase");
      return jsonResponse(ordersFixture);
    });

    const adapter = new ErliMarketplaceAdapter({ fetcher });
    const since = new Date("2026-12-01T00:00:00.000Z");
    const result = await adapter.fetchOrders(BASE_CREDS, since);

    expect(result.orders).toHaveLength(2);
    expect(result.nextCursor).toBeUndefined();

    const first = result.orders[0];
    expect(first).toBeDefined();
    expect(first?.externalOrderId).toBe("123456x0001");
    expect(first?.status).toBe(OrderStatus.PAID);
    expect(first?.paymentStatus).toBe(PaymentStatus.PAID);
    expect(first?.customerName).toBe("Jan Kowalski");
    expect(first?.deliveryAddress.name).toBe("Jan Kowalski");
    expect(first?.deliveryAddress.company).toBe("ACME Sp. z o.o.");
    expect(first?.deliveryAddress.countryCode).toBe("PL");
    expect(first?.invoiceAddress?.nip).toBe("1234567890");
    expect(first?.pickupPointId).toBe("WAW01A");
    expect(first?.totalGross).toBe(124.99);
    expect(first?.currency).toBe("PLN");
    expect(first?.items[0]?.sku).toBe("KUBEK-01");
    expect(first?.items[0]?.unitPriceGross).toBe(55);
    expect(first?.items[0]?.vatRate).toBe(23);
    expect(first?.metadata?.["buyerMessage"]).toBe(
      "Prosze zapakowac ostroznie",
    );
    expect(first?.metadata?.["invoiceRequired"]).toBe(true);

    const second = result.orders[1];
    expect(second).toBeDefined();
    expect(second?.status).toBe(OrderStatus.PACKED);
    expect(second?.paymentStatus).toBe(PaymentStatus.CASH_ON_DELIVERY);
    expect(second?.currency).toBe("EUR");
    expect(second?.totalGross).toBe(89);
    expect(second?.deliveryAddress.countryCode).toBe("DE");
    expect(second?.items[0]?.sku).toBe("EXT-102");
    expect(second?.items[0]?.vatRate).toBe(7);

    adapter.destroy();
  });

  it("sets nextCursor when orders page hits limit 200", async () => {
    const ordersFixture =
      loadFixture<Record<string, unknown>[]>("orders-search.json");
    const fullPage = Array.from({ length: 200 }, (_, i) => ({
      ...ordersFixture[0],
      id: `123456x${String(i + 1).padStart(4, "0")}`,
      cursor: `1796119500;123456x${String(i + 1).padStart(4, "0")}`,
    }));

    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(fullPage));
    const adapter = new ErliMarketplaceAdapter({ fetcher });
    const result = await adapter.fetchOrders(
      BASE_CREDS,
      new Date("2026-12-01T00:00:00.000Z"),
    );

    expect(result.orders).toHaveLength(200);
    expect(result.nextCursor).toBe("1796119500;123456x0200");
    adapter.destroy();
  });

  it("rejects malformed order payloads with SchemaValidationError", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse([{ id: "broken-order" }]),
    );
    const adapter = new ErliMarketplaceAdapter({ fetcher });

    await expect(
      adapter.fetchOrders(BASE_CREDS, new Date("2026-12-01T00:00:00.000Z")),
    ).rejects.toBeInstanceOf(SchemaValidationError);
    adapter.destroy();
  });

  it("syncs inventory using PATCH /products/batch-update with overrideFrozen stock by default", async () => {
    const capturedBodies: unknown[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{
        externalId: string;
      }>;
      capturedBodies.push(body);
      return jsonResponse(
        body.map((item) => ({
          externalId: item.externalId,
          status: 202,
          result: { updatedFields: ["stock"] },
        })),
      );
    });

    const adapter = new ErliMarketplaceAdapter({ fetcher });
    const items = Array.from({ length: 105 }, (_, idx) => ({
      sku: `SKU-${idx}`,
      externalOfferId: `EXT-${idx}`,
      stock: idx,
    }));

    await adapter.syncInventory(BASE_CREDS, items);

    expect(fetcher).toHaveBeenCalledTimes(2);
    const firstChunk = capturedBodies[0] as Array<Record<string, unknown>>;
    expect(firstChunk).toHaveLength(100);
    expect(firstChunk[0]).toEqual({
      externalId: "EXT-0",
      stock: 0,
      overrideFrozen: ["stock"],
    });

    await adapter.syncInventory({ ...BASE_CREDS, overrideFrozenStock: false }, [
      { sku: "SKU-1", externalOfferId: "EXT-1", stock: 5 },
    ]);
    const thirdCallBody = capturedBodies[2] as Array<Record<string, unknown>>;
    expect(thirdCallBody[0]).toEqual({
      externalId: "EXT-1",
      stock: 5,
    });
    adapter.destroy();
  });

  it("throws ErliApiError when batch-update returns item-level errors", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse([
        {
          externalId: "EXT-1",
          status: 403,
          error: {
            name: "Forbidden",
            message: "Missing product scope",
            errorCode: "SAI-12",
          },
        },
      ]),
    );

    const adapter = new ErliMarketplaceAdapter({ fetcher });
    await expect(
      adapter.syncInventory(BASE_CREDS, [
        { sku: "SKU-1", externalOfferId: "EXT-1", stock: 5 },
      ]),
    ).rejects.toBeInstanceOf(ErliApiError);
    adapter.destroy();
  });

  it("pushes external tracking, prevents duplicate tracking, and guards against status regression", async () => {
    const ordersFixture =
      loadFixture<Record<string, unknown>[]>("orders-search.json");
    const baseOrder = ordersFixture[0];
    const calls: Array<{ url: string; method: string; body: unknown }> = [];

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.endsWith("/orders/123456x0001")) {
        return jsonResponse(baseOrder);
      }
      if (method === "GET" && url.endsWith("/orders/123456x0002")) {
        return jsonResponse({
          ...baseOrder,
          id: "123456x0002",
          sellerStatus: "sent",
          deliveryTracking: {
            status: "sent",
            vendor: "inpost",
            trackingNumber: "INPOST123456",
          },
        });
      }
      const body = init?.body
        ? (JSON.parse(String(init.body)) as unknown)
        : null;
      calls.push({ url, method, body });
      if (url.endsWith("/shipping/external")) {
        return jsonResponse([{ id: 77, orderId: "123456x0001" }]);
      }
      return new Response(null, { status: 204 });
    });

    const adapter = new ErliMarketplaceAdapter({ fetcher });

    // Case 1: Order is in "created", tracking not yet attached -> attaches tracking + updates to "sent".
    await adapter.updateOrderStatus(
      BASE_CREDS,
      "123456x0001",
      OrderStatus.DISPATCHED,
      "INPOST123456",
      "INPOST",
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      url: "https://erli.pl/svc/shop-api/shipping/external",
      method: "POST",
      body: [
        {
          orderId: "123456x0001",
          vendor: "inpost",
          trackingNumber: "INPOST123456",
        },
      ],
    });
    expect(calls[1]).toEqual({
      url: "https://erli.pl/svc/shop-api/orders/123456x0001/status",
      method: "PATCH",
      body: { status: "sent" },
    });

    // Case 2: Order already has same tracking and is already "sent" -> skips both duplicate tracking and regression to "inProgress".
    calls.length = 0;
    await adapter.updateOrderStatus(
      BASE_CREDS,
      "123456x0002",
      OrderStatus.PACKED,
      "INPOST123456",
      "INPOST",
    );
    expect(calls).toHaveLength(0);

    // Case 3: Manual-status vendor receives "sent" when order status is DISPATCHED.
    calls.length = 0;
    await adapter.updateOrderStatus(
      BASE_CREDS,
      "123456x0001",
      OrderStatus.DISPATCHED,
      "CUSTOM-TRACK-1",
      "CUSTOM_COURIER",
    );
    expect(calls[0]?.body).toEqual([
      {
        orderId: "123456x0001",
        vendor: "ownTransport",
        trackingNumber: "CUSTOM-TRACK-1",
        status: "sent",
      },
    ]);
    adapter.destroy();
  });

  it("classifies 401, 403, and retries 429 with Retry-After", async () => {
    const authFetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ message: "Invalid token" }, 401),
    );
    const adapter1 = new ErliMarketplaceAdapter({ fetcher: authFetcher });
    await expect(
      adapter1.fetchOrderById(BASE_CREDS, "123456x0001"),
    ).rejects.toBeInstanceOf(ErliAuthenticationError);
    adapter1.destroy();

    const forbiddenFetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ message: "Forbidden" }, 403),
    );
    const adapter2 = new ErliMarketplaceAdapter({ fetcher: forbiddenFetcher });
    await expect(
      adapter2.fetchOrderById(BASE_CREDS, "123456x0001"),
    ).rejects.toBeInstanceOf(ErliAuthorizationError);
    adapter2.destroy();

    const ordersFixture = loadFixture<unknown[]>("orders-search.json");
    let attempt = 0;
    const retryFetcher = vi.fn<typeof fetch>(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "0" },
        });
      }
      return jsonResponse(ordersFixture[0]);
    });
    const adapter3 = new ErliMarketplaceAdapter({ fetcher: retryFetcher });
    const order = await adapter3.fetchOrderById(BASE_CREDS, "123456x0001");
    expect(order.externalOrderId).toBe("123456x0001");
    expect(retryFetcher).toHaveBeenCalledTimes(2);
    adapter3.destroy();
  });
});
