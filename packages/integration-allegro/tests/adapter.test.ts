import { describe, it, expect, vi } from "vitest";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { InMemoryRefreshLock, isRecord } from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "../src/adapter";
import {
  ensureFreshAllegroCredentials,
  resolveAllegroAuthBaseUrl,
} from "../src/client/oauth";
import {
  mapCheckoutFormToOrder,
  parsePolishStreetLine,
} from "../src/mappers/order-mapper";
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

    expect(order.deliveryAddress.city).toBe("Warszawa");
    expect(order.deliveryAddress.postalCode).toBe("00-850");
    expect(order.deliveryAddress.countryCode).toBe("PL");

    expect(order.invoiceAddress).toBeDefined();
    expect(order.invoiceAddress?.company).toBe("Kowalski Tech Sp. z o.o.");
    expect(order.invoiceAddress?.nip).toBe("5252525252");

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

  it("parses street, buildingNumber, and apartmentNumber and guards invoice fallback", () => {
    expect(parsePolishStreetLine("Marszałkowska 12A/4")).toEqual({
      street: "Marszałkowska",
      buildingNumber: "12A",
      apartmentNumber: "4",
    });
    expect(parsePolishStreetLine("ul. Jana Pawła II 45b m. 10")).toEqual({
      street: "ul. Jana Pawła II",
      buildingNumber: "45b",
      apartmentNumber: "10",
    });
    expect(parsePolishStreetLine("Prosta 20")).toEqual({
      street: "Prosta",
      buildingNumber: "20",
    });
    expect(parsePolishStreetLine("Rynek Glowny")).toEqual({
      street: "Rynek Glowny",
      buildingNumber: "1",
    });

    const mapped = mapCheckoutFormToOrder(credentials, {
      id: "allegro-order-no-person",
      status: "READY_FOR_PROCESSING",
      buyer: {
        id: "b-1",
        email: "buyer@example.com",
        login: "buyer_login",
        firstName: "Anna",
        lastName: "Nowak",
      },
      delivery: {
        address: {
          firstName: "Anna",
          lastName: "Nowak",
          street: "Długa 18B/7",
          city: "Kraków",
          zipCode: "31-147",
          countryCode: "PL",
        },
      },
      invoice: {
        required: true,
        address: {
          street: "Krótka 9",
          city: "Kraków",
          zipCode: "31-147",
          countryCode: "PL",
          company: null,
          naturalPerson: null,
        },
      },
      lineItems: [],
      summary: { totalToPay: { amount: "50.00", currency: "PLN" } },
      updatedAt: "2026-11-28T10:00:00.000Z",
    });

    expect(mapped.deliveryAddress.street).toBe("Długa");
    expect(mapped.deliveryAddress.buildingNumber).toBe("18B");
    expect(mapped.deliveryAddress.apartmentNumber).toBe("7");
    expect(mapped.invoiceAddress?.name).toBe("Anna Nowak");
    expect(mapped.invoiceAddress?.buildingNumber).toBe("9");
  });

  it("refreshes expiring Allegro OAuth2 credentials under lock and notifies callback", async () => {
    expect(
      resolveAllegroAuthBaseUrl("https://api.allegro.pl.allegrosandbox.pl"),
    ).toBe("https://allegro.pl.allegrosandbox.pl");
    expect(resolveAllegroAuthBaseUrl("https://api.allegro.pl")).toBe(
      "https://allegro.pl",
    );

    const onTokenRefreshed = vi.fn();
    const mockFetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: "fresh-access-token",
          refresh_token: "fresh-refresh-token",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const lock = new InMemoryRefreshLock();
    const updated = await ensureFreshAllegroCredentials({
      credentials: {
        ...credentials,
        refreshToken: "old-refresh-token",
        clientId: "client-id",
        clientSecret: "client-secret",
        tokenExpiresAt: Date.now() + 60_000,
      },
      lock,
      fetcher: mockFetcher,
      onTokenRefreshed,
    });

    expect(updated.accessToken).toBe("fresh-access-token");
    expect(updated.refreshToken).toBe("fresh-refresh-token");
    expect(onTokenRefreshed).toHaveBeenCalledWith(updated);
    expect(
      lock.isLocked(
        "lock:token-refresh:allegro:018d4d7a-1234-7000-8000-000000000002",
      ),
    ).toBe(false);
  });
});
