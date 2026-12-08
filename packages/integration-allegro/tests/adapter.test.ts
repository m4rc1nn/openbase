import { describe, it, expect, vi } from "vitest";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import {
  InMemoryRefreshLock,
  isRecord,
  SchemaValidationError,
} from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "../src/adapter";
import {
  AllegroAuthenticationError,
  AllegroAuthorizationError,
} from "../src/client/errors";
import {
  AllegroOAuthTokenError,
  ensureFreshAllegroCredentials,
  exchangeAllegroOAuthCode,
  resolveAllegroAuthBaseUrl,
} from "../src/client/oauth";
import {
  mapCheckoutFormToOrder,
  parsePolishStreetLine,
  resolveAllegroExternalCreatedAt,
} from "../src/mappers/order-mapper";
import {
  mapAllegroPaymentStatus,
  mapAllegroToOrderStatus,
  mapOrderStatusToAllegro,
} from "../src/mappers/status-mapper";
import checkoutFormsFixture from "./fixtures/checkout-forms.json" with { type: "json" };
import checkoutFormsProductionFixture from "./fixtures/checkout-forms-production.json" with { type: "json" };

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
    const rejection = adapter.fetchOrders(
      credentials,
      new Date("2026-11-23T00:00:00.000Z"),
    );
    await expect(rejection).rejects.toBeInstanceOf(SchemaValidationError);
    await expect(rejection).rejects.toThrow(
      "Validation failed for Allegro checkout-forms response",
    );
  });

  it("handles real production checkout forms with nullable buyer/payment/invoice fields without leaking company names into personal names", async () => {
    const mockFetcher: typeof fetch = async () =>
      new Response(JSON.stringify(checkoutFormsProductionFixture), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    const result = await adapter.fetchOrders(
      credentials,
      new Date("2026-12-01T00:00:00.000Z"),
    );

    expect(result.orders).toHaveLength(3);

    // 1. B2B buyer with null personal name on buyer, personal recipient on delivery, null invoice taxId
    const b2bWithRecipient = result.orders[0];
    expect(b2bWithRecipient).toBeDefined();
    if (!b2bWithRecipient) return;
    expect(b2bWithRecipient.customerName).toBe("Marek Zielinski");
    expect(b2bWithRecipient.deliveryAddress.name).toBe("Marek Zielinski");
    expect(b2bWithRecipient.deliveryAddress.company).toBe(
      "Slodka Firma Sp. z o.o.",
    );
    expect(b2bWithRecipient.invoiceAddress?.company).toBe(
      "Slodka Firma Sp. z o.o.",
    );
    expect(b2bWithRecipient.invoiceAddress?.nip).toBeUndefined();

    // 2. Company-only buyer with null personal names everywhere: must fall back to login, NEVER companyName
    const companyOnly = result.orders[1];
    expect(companyOnly).toBeDefined();
    if (!companyOnly) return;
    expect(companyOnly.customerName).toBe("acme_corporate");
    expect(companyOnly.deliveryAddress.name).toBe("acme_corporate");
    expect(companyOnly.deliveryAddress.company).toBe("ACME GmbH");
    expect(companyOnly.paymentStatus).toBe(PaymentStatus.CASH_ON_DELIVERY);
    expect(companyOnly.metadata?.allegroPaymentType).toBe("CASH_ON_DELIVERY");
    expect(companyOnly.pickupPointId).toBe("WAW99M");

    // 3. Unpaid BOUGHT order with entire payment/delivery/invoice objects set to null
    const unpaidBought = result.orders[2];
    expect(unpaidBought).toBeDefined();
    if (!unpaidBought) return;
    expect(unpaidBought.status).toBe(OrderStatus.NEW);
    expect(unpaidBought.paymentStatus).toBe(PaymentStatus.UNPAID);
    expect(unpaidBought.customerName).toBe("Kowalska");
    expect(unpaidBought.customerName).not.toContain("null");
    expect(unpaidBought.customerEmail).toBe("");
    expect(unpaidBought.totalGross).toBe(0);
    expect(unpaidBought.deliveryAddress.street).toBe("Brak ulicy");

    adapter.destroy();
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
    adapter.destroy();
  });

  it("maps messageToSeller, delivery.time.dispatch.to, pickupPoint name, and allegroInvoiceRequired into order metadata", () => {
    const mapped = mapCheckoutFormToOrder(credentials, {
      id: "allegro-msg-1",
      status: "READY_FOR_PROCESSING",
      buyer: {
        id: "buyer-1",
        login: "anna_klient",
        email: "anna@example.com",
        firstName: "Anna",
        lastName: "Nowak",
        phoneNumber: "+48500100200",
      },
      payment: {
        id: "pay-1",
        type: "ONLINE",
        provider: "PAYU",
        finishedAt: "2026-12-05T09:00:00.000Z",
        paidAmount: { amount: "120.00", currency: "PLN" },
      },
      delivery: {
        address: {
          firstName: "Anna",
          lastName: "Nowak",
          street: "Prosta 12/4",
          zipCode: "00-850",
          city: "Warszawa",
          countryCode: "PL",
          phoneNumber: "+48500100200",
        },
        method: {
          id: "method-paczkomat",
          name: "Allegro Paczkomat InPost",
        },
        pickupPoint: {
          id: "WAW01M",
          name: "Paczkomat Warszawa Prosta",
        },
        cost: { amount: "11.99", currency: "PLN" },
        time: {
          dispatch: {
            from: "2026-12-05T10:00:00.000Z",
            to: "2026-12-06T16:00:00+01:00",
          },
        },
      },
      invoice: {
        required: true,
        address: null,
      },
      messageToSeller: "  Proszę zapakować na prezent  ",
      lineItems: [
        {
          id: "li-1",
          offer: {
            id: "offer-1",
            name: "Kubek termiczny",
            external: { id: "SKU-KUBEK" },
          },
          quantity: 2,
          price: { amount: "54.00", currency: "PLN" },
          boughtAt: "2026-12-05T08:55:00.000Z",
        },
      ],
      fulfillment: { status: "NEW" },
      summary: { totalToPay: { amount: "120.00", currency: "PLN" } },
      updatedAt: "2026-12-05T09:01:00.000Z",
    });

    expect(mapped.metadata?.allegroBuyerLogin).toBe("anna_klient");
    expect(mapped.metadata?.allegroDeliveryMethod).toBe(
      "Allegro Paczkomat InPost",
    );
    expect(mapped.metadata?.allegroDeliveryMethodId).toBe("method-paczkomat");
    expect(mapped.metadata?.allegroPickupPointName).toBe(
      "Paczkomat Warszawa Prosta",
    );
    expect(mapped.metadata?.allegroMessageToSeller).toBe(
      "Proszę zapakować na prezent",
    );
    expect(mapped.metadata?.allegroDispatchDeadline).toBe(
      "2026-12-06T15:00:00.000Z",
    );
    expect(mapped.metadata?.allegroInvoiceRequired).toBe(true);
  });

  it("extracts extended fields from fixture", async () => {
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
    const order = result.orders[0];
    expect(order).toBeDefined();
    if (!order) return;
    expect(order.items).toHaveLength(1);
    const firstItem = order.items[0];
    expect(firstItem).toBeDefined();
    if (!firstItem) return;

    expect(firstItem.sku).toBe("SKU-MOUSE-01");
    expect(firstItem.quantity).toBe(1);
    expect(firstItem.unitPriceGross).toBe(179.99);
    adapter.destroy();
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
    expect(mapped.externalCreatedAt).toBe("2026-11-28T10:00:00.000Z");
  });

  it("derives externalCreatedAt from the earliest valid lineItems[].boughtAt and falls back to form.updatedAt when absent", () => {
    const baseForm = {
      id: "allegro-order-bought-at",
      status: "READY_FOR_PROCESSING" as const,
      buyer: {
        id: "b-1",
        login: "buyer_1",
        email: "buyer@example.test",
      },
      lineItems: [
        {
          id: "li-1",
          offer: { id: "offer-1", name: "Item 1" },
          quantity: 1,
          price: { amount: "10.00", currency: "PLN" },
          boughtAt: "2026-12-01T10:05:00.000Z",
        },
        {
          id: "li-2",
          offer: { id: "offer-2", name: "Item 2" },
          quantity: 1,
          price: { amount: "20.00", currency: "PLN" },
          boughtAt: "2026-12-01T10:00:00.000Z",
        },
        {
          id: "li-3",
          offer: { id: "offer-3", name: "Item 3" },
          quantity: 1,
          price: { amount: "30.00", currency: "PLN" },
          boughtAt: null,
        },
      ],
      updatedAt: "2026-12-04T20:15:00.000Z",
    };

    expect(resolveAllegroExternalCreatedAt(baseForm)).toBe(
      "2026-12-01T10:00:00.000Z",
    );

    const mapped = mapCheckoutFormToOrder(credentials, baseForm);
    expect(mapped.externalCreatedAt).toBe("2026-12-01T10:00:00.000Z");

    const fallbackForm = {
      ...baseForm,
      lineItems: [
        {
          id: "li-no-date",
          offer: { id: "offer-1", name: "Legacy Item" },
          quantity: 1,
          price: { amount: "10.00", currency: "PLN" },
          boughtAt: "invalid-date",
        },
      ],
    };
    expect(resolveAllegroExternalCreatedAt(fallbackForm)).toBe(
      "2026-12-04T20:15:00.000Z",
    );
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

  it("separates inbound and outbound Allegro status mappings and skips RETURNED", () => {
    expect(
      mapAllegroToOrderStatus("READY_FOR_PROCESSING", "READY_FOR_PICKUP"),
    ).toBe(OrderStatus.PACKED);
    expect(mapAllegroToOrderStatus("READY_FOR_PROCESSING", "SENT")).toBe(
      OrderStatus.DISPATCHED,
    );
    expect(mapAllegroToOrderStatus("READY_FOR_PROCESSING", "PICKED_UP")).toBe(
      OrderStatus.DELIVERED,
    );
    expect(mapAllegroToOrderStatus("READY_FOR_PROCESSING", "RETURNED")).toBe(
      OrderStatus.RETURNED,
    );
    expect(mapAllegroToOrderStatus("READY_FOR_PROCESSING", "SUSPENDED")).toBe(
      OrderStatus.PAID,
    );
    expect(
      mapAllegroToOrderStatus("READY_FOR_PROCESSING", "FUTURE_UNKNOWN_STATUS"),
    ).toBe(OrderStatus.PAID);

    expect(mapOrderStatusToAllegro(OrderStatus.NEW).type).toBe("SKIP");
    expect(mapOrderStatusToAllegro(OrderStatus.DELIVERED).type).toBe("SKIP");
    expect(mapOrderStatusToAllegro(OrderStatus.RETURNED).type).toBe("SKIP");
    expect(mapOrderStatusToAllegro(OrderStatus.CANCELLED).type).toBe("SKIP");
    expect(mapOrderStatusToAllegro(OrderStatus.PACKED)).toEqual({
      type: "UPDATE",
      status: "READY_FOR_SHIPMENT",
    });
    expect(mapOrderStatusToAllegro(OrderStatus.DISPATCHED)).toEqual({
      type: "UPDATE",
      status: "SENT",
    });
  });

  it("fetches single checkout form by ID and order events", async () => {
    const seenUrls: string[] = [];
    const adapter = new AllegroMarketplaceAdapter({
      fetcher: async (url) => {
        const urlStr = url.toString();
        seenUrls.push(urlStr);
        if (urlStr.includes("/order/events")) {
          return new Response(
            JSON.stringify({
              events: [
                {
                  id: "evt-1",
                  type: "FULFILLMENT_STATUS_CHANGED",
                  occurredAt: "2026-12-08T10:00:00Z",
                  order: {
                    checkoutForm: { id: "cf-123" },
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            id: "cf-123",
            status: "READY_FOR_PROCESSING",
            updatedAt: "2026-12-08T10:00:00Z",
            fulfillment: { status: "SENT" },
            buyer: {
              id: "buyer-1",
              email: "buyer@example.com",
              login: "buyer_login",
              firstName: "Jan",
              lastName: "Nowak",
            },
            payment: {
              id: "pay-1",
              type: "ONLINE",
              finishedAt: "2026-12-08T09:00:00Z",
              paidAmount: { amount: "50.00", currency: "PLN" },
            },
            delivery: {
              address: {
                firstName: "Jan",
                lastName: "Nowak",
                street: "Prosta 1",
                zipCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
              method: { id: "m-1", name: "InPost" },
            },
            lineItems: [
              {
                id: "li-1",
                offer: { id: "off-1", name: "Item 1" },
                quantity: 1,
                price: { amount: "50.00", currency: "PLN" },
                boughtAt: "2026-12-08T08:59:00Z",
              },
            ],
            summary: {
              totalToPay: { amount: "50.00", currency: "PLN" },
            },
          }),
          { status: 200 },
        );
      },
    });

    const creds = {
      accessToken: "token",
      accountId: "018d4d7a-1234-7000-8000-000000000001",
      integrationId: "018d4d7a-1234-7000-8000-000000000002",
    };

    const eventsRes = await adapter.fetchOrderEvents(creds, {
      from: "evt-0",
      types: ["FULFILLMENT_STATUS_CHANGED"],
    });
    expect(eventsRes.events).toHaveLength(1);
    expect(eventsRes.events[0]?.order.checkoutForm.id).toBe("cf-123");

    const order = await adapter.fetchOrderById(creds, "cf-123");
    expect(order.externalOrderId).toBe("cf-123");
    expect(order.status).toBe(OrderStatus.DISPATCHED);
    expect(seenUrls[0]).toContain("/order/events?from=evt-0");
    expect(seenUrls[1]).toContain("/order/checkout-forms/cf-123");
  });

  it("maps Allegro CASH_ON_DELIVERY payments to CASH_ON_DELIVERY until settled via codBookedPayments", () => {
    expect(
      mapAllegroPaymentStatus({
        id: null,
        type: "CASH_ON_DELIVERY",
        provider: null,
        finishedAt: null,
        paidAmount: null,
      }),
    ).toBe(PaymentStatus.CASH_ON_DELIVERY);

    // Allegro sets finishedAt when buyer submits the checkout form even though paidAmount is null for COD
    expect(
      mapAllegroPaymentStatus({
        id: "cod-pay-1",
        type: "CASH_ON_DELIVERY",
        provider: null,
        finishedAt: "2026-11-08T16:59:55.845Z",
        paidAmount: null,
      }),
    ).toBe(PaymentStatus.CASH_ON_DELIVERY);

    // Once Allegro Finance books the COD payout in codBookedPayments, paymentStatus becomes PAID
    expect(
      mapAllegroPaymentStatus(
        {
          id: "cod-pay-1",
          type: "CASH_ON_DELIVERY",
          provider: null,
          finishedAt: "2026-11-08T16:59:55.845Z",
          paidAmount: null,
        },
        [
          {
            paymentId: "booked-1",
            shipmentId: "ship-1",
            paidAmount: { amount: "136.28", currency: "PLN" },
            paidAt: "2026-11-12T10:00:00.000Z",
          },
        ],
      ),
    ).toBe(PaymentStatus.PAID);

    // Standard ONLINE orders stay UNPAID until finishedAt + positive paidAmount
    expect(
      mapAllegroPaymentStatus({
        id: "online-1",
        type: "ONLINE",
        provider: "P24",
        finishedAt: null,
        paidAmount: { amount: "100.00", currency: "PLN" },
      }),
    ).toBe(PaymentStatus.UNPAID);

    expect(
      mapAllegroPaymentStatus({
        id: "online-2",
        type: "ONLINE",
        provider: "P24",
        finishedAt: "2026-11-08T16:59:55.845Z",
        paidAmount: { amount: "100.00", currency: "PLN" },
      }),
    ).toBe(PaymentStatus.PAID);

    const mappedSettledCod = mapCheckoutFormToOrder(credentials, {
      id: "allegro-cod-settled-1",
      status: "READY_FOR_PROCESSING",
      buyer: {
        id: "b-cod-1",
        email: "cod@example.com",
        login: "cod_buyer",
        firstName: "Jan",
        lastName: "Nowak",
      },
      payment: {
        id: "pay-cod-1",
        type: "CASH_ON_DELIVERY",
        provider: null,
        finishedAt: "2026-11-08T16:59:55.845Z",
        paidAmount: null,
      },
      codBookedPayments: [
        {
          paymentId: "booked-1",
          shipmentId: "ship-1",
          paidAmount: { amount: "136.28", currency: "PLN" },
          paidAt: "2026-11-12T10:00:00.000Z",
        },
      ],
      delivery: {
        method: {
          id: "dpd_cod",
          name: "Allegro Odbiór w Punkcie DPD Pickup pobranie (AD)",
        },
      },
      lineItems: [],
      fulfillment: { status: "SENT" },
      summary: { totalToPay: { amount: "136.28", currency: "PLN" } },
      updatedAt: "2026-11-12T10:00:00.000Z",
    });

    expect(mappedSettledCod.status).toBe(OrderStatus.DISPATCHED);
    expect(mappedSettledCod.paymentStatus).toBe(PaymentStatus.PAID);
    expect(mappedSettledCod.metadata?.allegroPaymentType).toBe(
      "CASH_ON_DELIVERY",
    );
    expect(mappedSettledCod.metadata?.allegroCodBookedAmount).toBe(136.28);
  });

  it("attaches tracking idempotently using /order/carriers and updates fulfillment separately", async () => {
    const attachedShipments: Array<{
      carrierId: string;
      waybill: string;
      carrierName?: string;
    }> = [];
    let fulfillmentStatus = "READY_FOR_SHIPMENT";
    let failFirstPut = true;

    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (urlStr.endsWith("/order/carriers")) {
        return new Response(
          JSON.stringify({
            carriers: [
              { id: "ALLEGRO", name: "Allegro" },
              { id: "INPOST", name: "InPost" },
              { id: "OTHER", name: "Other" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (urlStr.endsWith("/order/checkout-forms/order-trk-1/shipments")) {
        if (init?.method === "GET") {
          return new Response(
            JSON.stringify({ shipments: attachedShipments }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        if (init?.method === "POST" && typeof init.body === "string") {
          const parsed = JSON.parse(init.body) as {
            carrierId: string;
            waybill: string;
            carrierName?: string;
          };
          attachedShipments.push(parsed);
          return new Response(JSON.stringify({ id: "ship-1" }), {
            status: 201,
          });
        }
      }

      if (urlStr.endsWith("/order/checkout-forms/order-trk-1")) {
        return new Response(
          JSON.stringify({
            ...checkoutFormsFixture.checkoutForms[0],
            id: "order-trk-1",
            fulfillment: { status: fulfillmentStatus },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (urlStr.endsWith("/order/checkout-forms/order-trk-1/fulfillment")) {
        if (failFirstPut) {
          failFirstPut = false;
          return new Response("Upstream error", { status: 503 });
        }
        if (typeof init?.body === "string") {
          const body = JSON.parse(init.body) as { status: string };
          fulfillmentStatus = body.status;
        }
        return new Response(JSON.stringify({ status: fulfillmentStatus }), {
          status: 200,
        });
      }

      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });

    await expect(
      adapter.updateOrderStatus(
        credentials,
        "order-trk-1",
        OrderStatus.DISPATCHED,
        "6123456789",
        "INPOST",
      ),
    ).rejects.toThrow("503");

    expect(attachedShipments).toHaveLength(1);
    expect(attachedShipments[0]).toEqual({
      carrierId: "INPOST",
      waybill: "6123456789",
    });

    await adapter.updateOrderStatus(
      credentials,
      "order-trk-1",
      OrderStatus.DISPATCHED,
      "6123456789",
      "INPOST",
    );

    expect(attachedShipments).toHaveLength(1);
    expect(fulfillmentStatus).toBe("SENT");

    await adapter.updateOrderStatus(
      credentials,
      "order-trk-1",
      OrderStatus.DISPATCHED,
      "999888777",
      "ALLEGRO",
    );
    expect(attachedShipments[1]).toEqual({
      carrierId: "OTHER",
      waybill: "999888777",
      carrierName: "Courier",
    });
  });

  it("classifies HTTP 401 as AllegroAuthenticationError and HTTP 403 as AllegroAuthorizationError", async () => {
    const adapter401 = new AllegroMarketplaceAdapter({
      fetcher: async () =>
        new Response(
          JSON.stringify({ errors: [{ userMessage: "Token expired" }] }),
          { status: 401, statusText: "Unauthorized" },
        ),
    });

    await expect(
      adapter401.fetchOrders(credentials, new Date("2026-11-23T00:00:00.000Z")),
    ).rejects.toBeInstanceOf(AllegroAuthenticationError);

    const adapter403 = new AllegroMarketplaceAdapter({
      fetcher: async () =>
        new Response(
          JSON.stringify({ errors: [{ userMessage: "Missing scope" }] }),
          { status: 403, statusText: "Forbidden" },
        ),
    });

    await expect(
      adapter403.fetchOrders(credentials, new Date("2026-11-23T00:00:00.000Z")),
    ).rejects.toBeInstanceOf(AllegroAuthorizationError);
  });

  it("exchanges OAuth2 authorization code and classifies invalid_grant errors", async () => {
    const okFetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          access_token: "new-access",
          refresh_token: "new-refresh",
          expires_in: 43200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const tokens = await exchangeAllegroOAuthCode({
      clientId: "cid",
      clientSecret: "csec",
      code: "auth-code-123",
      redirectUri: "http://localhost:3000/integrations/allegro/callback",
      fetcher: okFetcher,
    });

    expect(tokens.accessToken).toBe("new-access");
    expect(tokens.refreshToken).toBe("new-refresh");
    expect(tokens.expiresAt).toBeGreaterThan(Date.now());

    const badFetcher: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "Refresh token expired",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      exchangeAllegroOAuthCode({
        clientId: "cid",
        clientSecret: "csec",
        code: "bad-code",
        redirectUri: "http://localhost:3000/integrations/allegro/callback",
        fetcher: badFetcher,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AllegroOAuthTokenError && err.isInvalidGrant === true,
    );
  });
});
