import { describe, it, expect } from "vitest";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { isRecord } from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "../src/adapter.js";
import checkoutFormsFixture from "./fixtures/checkout-forms.json" with { type: "json" };

describe("AllegroMarketplaceAdapter (Fixture Replay)", () => {
  const credentials = {
    accessToken: "mock-allegro-oauth-token-12345",
    baseUrl: "https://api.allegro.mock",
    accountId: "018d4d7a-1234-7000-8000-000000000001",
    integrationId: "018d4d7a-1234-7000-8000-000000000002",
  };

  it("validates credentials properly", async () => {
    const adapter = new AllegroMarketplaceAdapter();
    expect(await adapter.validateCredentials(credentials)).toBe(true);
    expect(await adapter.validateCredentials({})).toBe(false);
  });

  it("fails gracefully with TypeBox validation error when external response is malformed", async () => {
    const mockFetcher: typeof fetch = async () => {
      return new Response(
        JSON.stringify({ checkoutForms: [{ invalid: "payload" }], count: 1 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    await expect(
      adapter.fetchOrders(credentials, new Date("2026-11-23T00:00:00.000Z")),
    ).rejects.toThrow("Validation failed for Allegro checkout-forms response");
  });

  it("fetches and parses checkout forms into OpenBase CreateOrderRequest format", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      const urlStr = url.toString();
      if (urlStr.includes("/order/checkout-forms")) {
        return new Response(JSON.stringify(checkoutFormsFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    const result = await adapter.fetchOrders(
      credentials,
      new Date("2026-11-23T00:00:00.000Z"),
    );

    expect(result.orders).toHaveLength(1);
    const order = result.orders[0];
    expect(order).toBeDefined();
    if (!order) return;

    expect(order.externalOrderId).toBe("allegro-order-101");
    expect(order.status).toBe(OrderStatus.PAID);
    expect(order.paymentStatus).toBe(PaymentStatus.PAID);
    expect(order.customerName).toBe("Jan Kowalski");
    expect(order.customerEmail).toBe("jan.kowalski@example.com");
    expect(order.totalGross).toBe(179.99);
    expect(order.currency).toBe("PLN");
    expect(order.pickupPointId).toBe("WAW01M");

    // Delivery address
    expect(order.deliveryAddress.city).toBe("Warszawa");
    expect(order.deliveryAddress.postalCode).toBe("00-850");
    expect(order.deliveryAddress.countryCode).toBe("PL");

    // Invoice address with NIP
    expect(order.invoiceAddress).toBeDefined();
    expect(order.invoiceAddress?.company).toBe("Kowalski Tech Sp. z o.o.");
    expect(order.invoiceAddress?.nip).toBe("5252525252");

    // Items
    expect(order.items).toHaveLength(1);
    const firstItem = order.items[0];
    expect(firstItem).toBeDefined();
    if (!firstItem) return;

    expect(firstItem.sku).toBe("SKU-MOUSE-01");
    expect(firstItem.quantity).toBe(1);
    expect(firstItem.unitPriceGross).toBe(179.99);
  });

  it("updates order fulfillment status to READY_FOR_SHIPMENT when PACKED", async () => {
    let capturedBody: string | undefined;

    const mockFetcher: typeof fetch = async (url, init) => {
      if (
        url.toString().includes("/order/checkout-forms/order-1/fulfillment")
      ) {
        if (typeof init?.body === "string") {
          capturedBody = init.body;
        }
        return new Response(JSON.stringify({ status: "SUCCESS" }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    await adapter.updateOrderStatus(credentials, "order-1", OrderStatus.PACKED);

    expect(capturedBody).toBeDefined();
    if (capturedBody) {
      expect(JSON.parse(capturedBody)).toEqual({
        status: "READY_FOR_SHIPMENT",
      });
    }
  });

  it("syncs inventory quantities by executing offer quantity change commands", async () => {
    const updatedOffers: Array<{ offerId: string; quantity: number }> = [];

    const mockFetcher: typeof fetch = async (url, init) => {
      if (url.toString().includes("/sale/offer-quantity-change-commands")) {
        if (typeof init?.body === "string") {
          const body: unknown = JSON.parse(init.body);
          if (
            isRecord(body) &&
            Array.isArray(body.offerCriteria) &&
            body.offerCriteria[0] &&
            isRecord(body.offerCriteria[0]) &&
            Array.isArray(body.offerCriteria[0].offers) &&
            body.offerCriteria[0].offers[0] &&
            isRecord(body.offerCriteria[0].offers[0]) &&
            typeof body.offerCriteria[0].offers[0].id === "string" &&
            isRecord(body.modification) &&
            typeof body.modification.value === "number"
          ) {
            updatedOffers.push({
              offerId: body.offerCriteria[0].offers[0].id,
              quantity: body.modification.value,
            });
          }
        }
        return new Response(JSON.stringify({ id: "cmd-1" }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    await adapter.syncInventory(credentials, [
      { sku: "offer-100", stock: 15 },
      { sku: "offer-200", stock: 0 },
    ]);

    expect(updatedOffers).toEqual([
      { offerId: "offer-100", quantity: 15 },
      { offerId: "offer-200", quantity: 0 },
    ]);
  });
});
