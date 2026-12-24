import { describe, it, expect } from "vitest";
import { Value } from "@sinclair/typebox/value";
import {
  AddressSchema,
  CreateOrderRequestSchema,
  BatchUpdateOrderStatusSchema,
  CreateShipmentPayloadSchema,
  ShipmentResultSchema,
  InboundWebhookEventSchema,
  ProblemDetailsSchema,
  PaginationQuerySchema,
  OrderStatus,
  PaymentStatus,
  LabelFormat,
  WebhookEventStatus,
  IntegrationType,
  IntegrationStatus,
  CoreIntegrationProvider,
  IntegrationSchema,
  PROVIDER_BASE_URLS,
  getExpectedIntegrationTypeForProvider,
  resolveIntegrationBaseUrl,
  validateAllegroCredentials,
  validateInPostCredentials,
  ListStorageVariantsResponseSchema,
  ProductStatus,
  ProductVariantKind,
  AnalyticsSlowStockVariantSchema,
  BulkEditProductRowInputSchema,
  SetStockAdjustmentRequestSchema,
  StorageVariantSort,
} from "../src/index";

describe("OpenBase Contracts & DTOs Validation", () => {
  describe("AddressSchema", () => {
    it("validates a standard Polish shipping address", () => {
      const validAddress = {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "10",
        apartmentNumber: "4",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
        phoneNumber: "+48123456789",
        email: "jan.kowalski@example.com",
      };

      expect(Value.Check(AddressSchema, validAddress)).toBe(true);
    });

    it("rejects address with empty required fields", () => {
      const invalidAddress = {
        name: "",
        street: "Prosta",
        buildingNumber: "10",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
      };

      expect(Value.Check(AddressSchema, invalidAddress)).toBe(false);
    });
  });

  describe("Order DTOs", () => {
    const validAddress = {
      name: "Jan Kowalski",
      street: "Prosta",
      buildingNumber: "10",
      postalCode: "00-850",
      city: "Warszawa",
      countryCode: "PL",
    };

    it("validates a conforming CreateOrderRequest", () => {
      const orderPayload = {
        accountId: "018d4d7a-1234-7000-8000-000000000001",
        integrationId: "018d4d7a-1234-7000-8000-000000000002",
        externalOrderId: "ALLEGRO-100234",
        status: OrderStatus.NEW,
        paymentStatus: PaymentStatus.PAID,
        customerName: "Jan Kowalski",
        customerEmail: "jan@example.com",
        deliveryAddress: validAddress,
        totalGross: 149.99,
        currency: "PLN",
        items: [
          {
            id: "018d4d7a-1234-7000-8000-000000000003",
            orderId: "018d4d7a-1234-7000-8000-000000000004",
            sku: "SKU-PROD-1",
            name: "Bezprzewodowa mysz ergonomiczna",
            quantity: 1,
            unitPriceGross: 149.99,
            vatRate: 23,
          },
        ],
      };

      expect(Value.Check(CreateOrderRequestSchema, orderPayload)).toBe(true);
    });

    it("rejects order with negative price or zero item quantity", () => {
      const invalidOrderPayload = {
        accountId: "018d4d7a-1234-7000-8000-000000000001",
        integrationId: "018d4d7a-1234-7000-8000-000000000002",
        externalOrderId: "ALLEGRO-100234",
        status: OrderStatus.NEW,
        paymentStatus: PaymentStatus.PAID,
        customerName: "Jan Kowalski",
        customerEmail: "jan@example.com",
        deliveryAddress: validAddress,
        totalGross: -10,
        currency: "PLN",
        items: [
          {
            id: "018d4d7a-1234-7000-8000-000000000003",
            orderId: "018d4d7a-1234-7000-8000-000000000004",
            sku: "SKU-PROD-1",
            name: "Produkt testowy",
            quantity: 0,
            unitPriceGross: 10,
            vatRate: 23,
          },
        ],
      };

      expect(Value.Check(CreateOrderRequestSchema, invalidOrderPayload)).toBe(
        false,
      );
    });

    it("validates batch order status updates", () => {
      const validBatch = {
        orderIds: ["018d4d7a-1234-7000-8000-000000000001"],
        status: OrderStatus.PACKED,
      };

      expect(Value.Check(BatchUpdateOrderStatusSchema, validBatch)).toBe(true);

      const emptyBatch = {
        orderIds: [],
        status: OrderStatus.PACKED,
      };

      expect(Value.Check(BatchUpdateOrderStatusSchema, emptyBatch)).toBe(false);
    });
  });

  describe("Courier DTOs", () => {
    const validAddress = {
      name: "Magazyn Centralny",
      street: "Magazynowa",
      buildingNumber: "1",
      postalCode: "01-001",
      city: "Warszawa",
      countryCode: "PL",
    };

    it("validates CreateShipmentPayload with pickup point", () => {
      const payload = {
        orderId: "018d4d7a-1234-7000-8000-000000000001",
        sender: validAddress,
        receiver: {
          ...validAddress,
          pickupPointId: "WAW01M",
        },
        packages: [
          {
            weightKg: 2.5,
            dimensions: {
              lengthCm: 30,
              widthCm: 20,
              heightCm: 15,
            },
          },
        ],
      };

      expect(Value.Check(CreateShipmentPayloadSchema, payload)).toBe(true);
    });

    it("validates ShipmentResult", () => {
      const result = {
        shipmentId: "INPOST-SHIP-99123",
        trackingNumber: "628000123456789012345678",
        labelFormat: LabelFormat.PDF,
      };

      expect(Value.Check(ShipmentResultSchema, result)).toBe(true);
    });
  });

  describe("Webhooks and Problem Details", () => {
    it("validates InboundWebhookEvent", () => {
      const event = {
        source: "ALLEGRO",
        externalEventId: "evt_123456",
        eventType: "ORDER_CREATED",
        payload: { id: "order-123" },
      };

      expect(Value.Check(InboundWebhookEventSchema, event)).toBe(true);
    });

    it("validates RFC 7807 ProblemDetailsSchema", () => {
      const problem = {
        type: "urn:problem-type:validation",
        title: "Validation Error",
        status: 400,
        detail: "Field customerEmail is invalid",
        invalidParams: [
          {
            name: "customerEmail",
            reason: "Must be a valid email address",
          },
        ],
      };

      expect(Value.Check(ProblemDetailsSchema, problem)).toBe(true);
    });

    it("applies PaginationQuery defaults via Value.Default", () => {
      const query: Record<string, unknown> = {};
      Value.Default(PaginationQuerySchema, query);
      expect(query.page).toBe(1);
      expect(query.limit).toBe(50);
      expect(query.sortOrder).toBe("desc");
      expect(query.sortBy).toBe("createdAt");
    });
  });

  describe("Integration Enums & Contracts", () => {
    it("exposes TypeScript enums with UPPER_CASE members across the domain", () => {
      expect(OrderStatus.NEW).toBe("NEW");
      expect(OrderStatus.DISPATCHED).toBe("DISPATCHED");
      expect(PaymentStatus.PAID).toBe("PAID");
      expect(PaymentStatus.CASH_ON_DELIVERY).toBe("CASH_ON_DELIVERY");
      expect(PaymentStatus.PARTIALLY_REFUNDED).toBe("PARTIALLY_REFUNDED");
      expect(LabelFormat.PDF).toBe("PDF");
      expect(WebhookEventStatus.PROCESSED).toBe("PROCESSED");

      expect(IntegrationType.MARKETPLACE).toBe("MARKETPLACE");
      expect(IntegrationType.COURIER).toBe("COURIER");
      expect(IntegrationType.INVOICE).toBe("INVOICE");

      expect(IntegrationStatus.ACTIVE).toBe("ACTIVE");
      expect(IntegrationStatus.INACTIVE).toBe("INACTIVE");
      expect(IntegrationStatus.ERROR).toBe("ERROR");

      expect(CoreIntegrationProvider.ALLEGRO).toBe("ALLEGRO");
      expect(CoreIntegrationProvider.INPOST).toBe("INPOST");
    });

    it("validates an integration configured with built-in core provider", () => {
      const allegroIntegration = {
        id: "018d4d7a-1234-7000-8000-000000000010",
        accountId: "018d4d7a-1234-7000-8000-000000000001",
        name: "Główne konto Allegro",
        type: IntegrationType.MARKETPLACE,
        provider: CoreIntegrationProvider.ALLEGRO,
        status: IntegrationStatus.ACTIVE,
        config: { sandbox: false },
        createdAt: "2026-11-23T20:00:00.000Z",
        updatedAt: "2026-11-23T20:00:00.000Z",
      };

      expect(Value.Check(IntegrationSchema, allegroIntegration)).toBe(true);
    });

    it("validates an extensible integration configured with a custom pluggable provider slug", () => {
      const customIntegration = {
        id: "018d4d7a-1234-7000-8000-000000000011",
        accountId: "018d4d7a-1234-7000-8000-000000000001",
        name: "Własny kurier lokalny",
        type: IntegrationType.COURIER,
        provider: "custom_courier_plugin",
        status: IntegrationStatus.ACTIVE,
        config: {},
        createdAt: "2026-11-23T20:00:00.000Z",
        updatedAt: "2026-11-23T20:00:00.000Z",
      };

      expect(Value.Check(IntegrationSchema, customIntegration)).toBe(true);
    });

    it("resolves sandbox URLs with explicit baseUrl override and validates core credentials", () => {
      expect(
        resolveIntegrationBaseUrl(
          CoreIntegrationProvider.ALLEGRO,
          { accessToken: "tok" },
          { sandbox: true },
        ),
      ).toBe(PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].sandbox);

      expect(
        resolveIntegrationBaseUrl(
          CoreIntegrationProvider.INPOST,
          { token: "tok", organizationId: "org-1" },
          { sandbox: true },
        ),
      ).toBe(PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST].sandbox);

      expect(
        resolveIntegrationBaseUrl(
          CoreIntegrationProvider.ALLEGRO,
          { accessToken: "tok", baseUrl: "https://custom.allegro.local" },
          { sandbox: true },
        ),
      ).toBe("https://custom.allegro.local");

      expect(
        resolveIntegrationBaseUrl(
          CoreIntegrationProvider.ALLEGRO,
          { accessToken: "tok" },
          { sandbox: false },
        ),
      ).toBeUndefined();

      expect(getExpectedIntegrationTypeForProvider("allegro")).toBe(
        IntegrationType.MARKETPLACE,
      );
      expect(getExpectedIntegrationTypeForProvider("INPOST")).toBe(
        IntegrationType.COURIER,
      );
      expect(
        getExpectedIntegrationTypeForProvider("CUSTOM_ERP"),
      ).toBeUndefined();

      expect(validateAllegroCredentials({ accessToken: "tok-1" }).valid).toBe(
        true,
      );
      expect(validateAllegroCredentials({ accessToken: "" }).valid).toBe(false);

      expect(
        validateInPostCredentials({ token: "tok-1", organizationId: "org-1" })
          .valid,
      ).toBe(true);
      expect(validateInPostCredentials({ token: "tok-1" }).valid).toBe(false);
    });
  });

  describe("ListStorageVariantsResponseSchema", () => {
    it("validates a flat storage variant row without Intersect additionalProperties conflict", () => {
      const payload = {
        data: [
          {
            id: "018d4d7a-1234-7000-8000-000000000001",
            accountId: "018d4d7a-1234-7000-8000-000000000002",
            productId: "018d4d7a-1234-7000-8000-000000000003",
            kind: ProductVariantKind.STANDARD,
            sku: "SKU-1",
            ean: null,
            name: "Default",
            imageUrl: null,
            priceGross: "19.99",
            purchasePriceGross: "10.00",
            currency: "PLN",
            vatRate: "23.00",
            weightGrams: null,
            lengthMm: null,
            widthMm: null,
            heightMm: null,
            attributes: {},
            aggregateRevision: 1,
            totalOnHand: 5,
            totalReserved: 1,
            totalUnreserved: 4,
            totalSellable: 4,
            safetyStock: 0,
            minStockAlert: 10,
            isBelowMinStock: true,
            plannedIncomingQuantity: 20,
            plannedDeliveriesCount: 1,
            nextPlannedAt: "2026-12-30T10:00:00.000Z",
            sold7d: 2,
            sold30d: 8,
            daysOfStockLeft: 15,
            lastSoldAt: "2026-12-24T10:00:00.000Z",
            nearestExpiresAt: null,
            nearExpiryQuantity: 0,
            listingsCount: 1,
            usedInBundlesCount: 0,
            createdAt: "2026-12-01T10:00:00.000Z",
            updatedAt: "2026-12-24T10:00:00.000Z",
            productName: "Coffee",
            productStatus: ProductStatus.ACTIVE,
            productCategory: null,
            productImageUrl: null,
            productVariantCount: 1,
            linkedIntegrations: [],
          },
        ],
        pageInfo: {
          hasMore: false,
          nextCursor: null,
          limit: 50,
          totalCount: 1,
        },
        summary: {
          nearExpiryProductsCount: 0,
          nearExpiryVariantsCount: 0,
          belowMinStockVariantsCount: 1,
        },
      };

      expect(Value.Check(ListStorageVariantsResponseSchema, payload)).toBe(
        true,
      );
    });

    it("enforces MAX_PG_INT32 bounds, drops unsupported sort values, and allows null slow-stock cost", () => {
      const baseSet = {
        mode: "SET",
        variantId: "018d4d7a-1234-7000-8000-000000000001",
        quantity: 10,
        expectedStockVersion: 0,
        reason: "Check",
      };
      expect(
        Value.Check(SetStockAdjustmentRequestSchema, {
          ...baseSet,
          minStockAlert: 2_147_483_647,
        }),
      ).toBe(true);
      expect(
        Value.Check(SetStockAdjustmentRequestSchema, {
          ...baseSet,
          minStockAlert: 2_147_483_648,
        }),
      ).toBe(false);
      expect(
        Value.Check(BulkEditProductRowInputSchema, {
          productId: "018d4d7a-1234-7000-8000-000000000001",
          variantId: "018d4d7a-1234-7000-8000-000000000002",
          expectedUpdatedAt: "2026-12-24T10:00:00.000Z",
          safetyStock: 2_147_483_648,
        }),
      ).toBe(false);
      expect(Object.values(StorageVariantSort)).toEqual([
        "createdAt",
        "sellableAsc",
      ]);
      expect(
        Value.Check(AnalyticsSlowStockVariantSchema, {
          variantId: "018d4d7a-1234-7000-8000-000000000001",
          productId: "018d4d7a-1234-7000-8000-000000000002",
          productName: "Coffee",
          variantName: "250g",
          sku: "COF-250",
          imageUrl: null,
          totalOnHand: 5,
          sold30d: 0,
          stockCostValue: null,
          nearestExpiresAt: null,
        }),
      ).toBe(true);
    });
  });
});
