import { describe, it, expect, vi } from "vitest";
import {
  OrderStatus,
  PaymentStatus,
  type OrderSummary,
} from "@openbase/contracts";
import type { OrdersService } from "../../../src/services/orders.service";
import { UnprocessableEntityError } from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const INTEGRATION_ID = "550e8400-e29b-41d4-a716-446655440010";

function makeOrderSummary(status: OrderStatus = OrderStatus.NEW): OrderSummary {
  return {
    id: ORDER_ID,
    accountId: ACCOUNT_ID,
    integrationId: INTEGRATION_ID,
    externalOrderId: "EXT-1001",
    status,
    paymentStatus: PaymentStatus.PAID,
    customerName: "Jan Kowalski",
    customerEmail: "jan@example.test",
    customerPhone: null,
    deliveryAddress: {
      name: "Jan Kowalski",
      street: "Marszalkowska",
      buildingNumber: "1",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    },
    invoiceAddress: null,
    pickupPointId: null,
    totalGross: "199.99",
    currency: "PLN",
    itemsCount: 2,
    totalUnits: 3,
    metadata: {},
    externalCreatedAt: null,
    createdAt: "2026-11-26T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
  };
}

describe("Orders /api/v1/orders routes", () => {
  it("lists orders with cursor pagination and fetches order details", async () => {
    const ctx = await createJwtTestContext();
    const order = makeOrderSummary();
    const service: OrdersService = {
      listOrders: vi.fn().mockResolvedValue({
        data: [order],
        pageInfo: { nextCursor: "abc", hasMore: true, limit: 50 },
      }),
      getOrderDetail: vi.fn().mockResolvedValue({
        order,
        items: [
          {
            id: "550e8400-e29b-41d4-a716-446655440021",
            orderId: ORDER_ID,
            productId: "550e8400-e29b-41d4-a716-446655440040",
            variantId: "550e8400-e29b-41d4-a716-446655440050",
            sku: "SKU-001",
            ean: "5901234567890",
            name: "Widget",
            imageUrl: null,
            quantity: 2,
            unitPriceGross: "99.99",
            vatRate: "23.00",
            metadata: {},
            createdAt: "2026-11-26T12:00:00.000Z",
          },
        ],
        statusHistory: [],
        shipment: {
          id: "550e8400-e29b-41d4-a716-446655440099",
          carrier: "INPOST",
          trackingNumber: "INPOST123456",
          trackingUrl:
            "https://inpost.pl/sledzenie-przesylek?number=INPOST123456",
          status: "CREATED",
          labelFormat: "PDF",
          hasLabel: true,
        },
      }),
      updateOrderStatus: vi.fn(),
      batchUpdateOrderStatus: vi.fn(),
    };

    const app = await ctx.createApp({ orders: service });
    const token = await ctx.signUserToken({ scopes: ["orders:read"] });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/orders?status=NEW&limit=20&createdFrom=2026-11-01&createdTo=2026-11-28",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data).toHaveLength(1);
    expect(listRes.json().data[0].itemsCount).toBe(2);
    expect(listRes.json().data[0].totalUnits).toBe(3);
    expect(listRes.json().pageInfo.hasMore).toBe(true);
    expect(service.listOrders).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        status: OrderStatus.NEW,
        createdFrom: "2026-11-01",
        createdTo: "2026-11-28",
      }),
    );

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().order.id).toBe(ORDER_ID);
    expect(detailRes.json().items[0].productId).toBe(
      "550e8400-e29b-41d4-a716-446655440040",
    );
    expect(detailRes.json().items[0].variantId).toBe(
      "550e8400-e29b-41d4-a716-446655440050",
    );

    await app.close();
  });

  it("handles valid status transitions and returns 422 on invalid transitions", async () => {
    const ctx = await createJwtTestContext();
    const service: OrdersService = {
      listOrders: vi.fn(),
      getOrderDetail: vi.fn(),
      updateOrderStatus: vi
        .fn()
        .mockResolvedValueOnce(makeOrderSummary(OrderStatus.PAID))
        .mockRejectedValueOnce(
          new UnprocessableEntityError(
            "Cannot transition order from 'NEW' to 'PACKED'.",
          ),
        ),
      batchUpdateOrderStatus: vi.fn().mockResolvedValue({
        updatedCount: 1,
        orders: [makeOrderSummary(OrderStatus.PAID)],
      }),
    };

    const app = await ctx.createApp({ orders: service });
    const token = await ctx.signUserToken({ scopes: ["orders:write"] });

    const okRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${ORDER_ID}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: "PAID", reason: "Payment confirmed" },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().status).toBe("PAID");

    const badTransitionRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${ORDER_ID}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: "PACKED" },
    });
    expect(badTransitionRes.statusCode).toBe(422);
    expect(badTransitionRes.json().type).toBe(
      "urn:problem-type:unprocessable-entity",
    );

    const batchRes = await app.inject({
      method: "POST",
      url: "/api/v1/orders/batch-status",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        orderIds: [ORDER_ID],
        status: "PAID",
      },
    });
    expect(batchRes.statusCode).toBe(200);
    expect(batchRes.json().updatedCount).toBe(1);

    await app.close();
  });
});

it("scopes sales to the authenticated tenant and rejects reversed ranges", async () => {
  const ctx = await createJwtTestContext();
  const salesDashboard = vi.fn().mockResolvedValue({
    queue: { due: 0, unpaid: 0 },
    asOf: "2026-03-29 12:00",
    comparisons: [],
    accounts: [],
    products: [],
    buckets: [],
  });
  const app = await ctx.createApp({ salesDashboard });
  try {
    const token = await ctx.signUserToken({ scopes: ["orders:read"] });
    const headers = { authorization: "Bearer " + token };
    const url = "/api/v1/orders/dashboard?from=2026-03-29&to=";
    expect(
      (await app.inject({ url: url + "2026-03-28", headers })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ url: url + "2026-03-29", headers })).statusCode,
    ).toBe(200);
    expect(salesDashboard).toHaveBeenCalledTimes(1);
    expect(salesDashboard).toHaveBeenCalledWith(ACCOUNT_ID, {
      from: "2026-03-29",
      to: "2026-03-29",
    });
  } finally {
    await app.close();
  }
});
