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
} from "../src/index.js";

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
        status: "NEW" as const,
        paymentStatus: "PAID" as const,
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
        status: "NEW" as const,
        paymentStatus: "PAID" as const,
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
        status: "PACKED" as const,
      };

      expect(Value.Check(BatchUpdateOrderStatusSchema, validBatch)).toBe(true);

      const emptyBatch = {
        orderIds: [],
        status: "PACKED" as const,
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

    it("validates ShipmentResult with PDF label buffer", () => {
      const result = {
        shipmentId: "INPOST-SHIP-99123",
        trackingNumber: "628000123456789012345678",
        labelFormat: "PDF" as const,
        labelBufferBase64: "JVBERi0xLjQKJ...",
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
        type: "https://openbase.org/errors/validation",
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
});
