import { describe, expect, it, vi } from "vitest";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import type { AuthContext } from "@openbase/authorization";
import type { DbClient } from "@openbase/database";
import { createDrizzleOrdersService } from "../../src/services/orders.service";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "user-1",
  actorType: "user",
  role: "admin",
  scopes: ["orders:read", "orders:write"],
};

const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const ORDER_ITEM_1 = "550e8400-e29b-41d4-a716-446655440021";
const ORDER_ITEM_2 = "550e8400-e29b-41d4-a716-446655440022";
const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440040";
const VARIANT_ID_ACTIVE = "550e8400-e29b-41d4-a716-446655440050";
const VARIANT_ID_RELEASED = "550e8400-e29b-41d4-a716-446655440051";

function makeDbOrderRow() {
  const now = new Date("2026-12-01T12:00:00.000Z");
  return {
    id: ORDER_ID,
    accountId: AUTH.accountId,
    integrationId: "550e8400-e29b-41d4-a716-446655440010",
    externalOrderId: "EXT-2001",
    status: OrderStatus.PAID,
    paymentStatus: PaymentStatus.PAID,
    customerName: "Anna Nowak",
    customerEmail: "anna@example.test",
    customerPhone: "+48123456789",
    deliveryAddress: {
      name: "Anna Nowak",
      street: "Zlota",
      buildingNumber: "12",
      postalCode: "00-019",
      city: "Warszawa",
      countryCode: "PL",
    },
    invoiceAddress: null,
    pickupPointId: "WAW01M",
    totalGross: "299.90",
    currency: "PLN",
    metadata: {},
    externalCreatedAt: now,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

describe("createDrizzleOrdersService enrichment", () => {
  it("batch-aggregates itemsCount and totalUnits in listOrders without N+1 queries", async () => {
    const orderRow = makeDbOrderRow();
    let selectCall = 0;

    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectCall += 1;
        if (selectCall === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([orderRow]),
                }),
              }),
            }),
          };
        }
        if (selectCall === 2) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              groupBy: vi.fn().mockResolvedValue([
                {
                  orderId: ORDER_ID,
                  itemsCount: 2,
                  totalUnits: 5,
                },
              ]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const result = await service.listOrders(AUTH, { limit: 50 });

    expect(mockDb.select).toHaveBeenCalledTimes(3);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.itemsCount).toBe(2);
    expect(result.data[0]?.totalUnits).toBe(5);
  });

  it("preserves CASH_ON_DELIVERY paymentStatus when serializing order summaries", async () => {
    const orderRow = {
      ...makeDbOrderRow(),
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
    };
    let selectCall = 0;

    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectCall += 1;
        if (selectCall === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([orderRow]),
                }),
              }),
            }),
          };
        }
        if (selectCall === 2) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              groupBy: vi.fn().mockResolvedValue([]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const result = await service.listOrders(AUTH, {
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      limit: 50,
    });

    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.paymentStatus).toBe(PaymentStatus.CASH_ON_DELIVERY);
  });

  it("hydrates productId/variantId strictly from inventoryReservations and leaves unlinked items null", async () => {
    const orderRow = makeDbOrderRow();
    const createdAt = new Date("2026-12-01T12:00:00.000Z");
    let selectCall = 0;

    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectCall += 1;
        if (selectCall === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([orderRow]),
              }),
            }),
          };
        }
        if (selectCall === 2) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                {
                  id: ORDER_ITEM_1,
                  orderId: ORDER_ID,
                  sku: "SKU-LINKED",
                  ean: "5901234567890",
                  name: "Linked Item",
                  imageUrl: null,
                  quantity: 2,
                  unitPriceGross: "100.00",
                  vatRate: "23.00",
                  metadata: {},
                  createdAt,
                },
                {
                  id: ORDER_ITEM_2,
                  orderId: ORDER_ID,
                  sku: "SKU-UNLINKED",
                  ean: null,
                  name: "Unlinked Item",
                  imageUrl: null,
                  quantity: 1,
                  unitPriceGross: "99.90",
                  vatRate: "23.00",
                  metadata: {},
                  createdAt,
                },
              ]),
            }),
          };
        }
        if (selectCall === 3) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([]),
              }),
            }),
          };
        }
        if (selectCall === 4) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  orderBy: vi.fn().mockResolvedValue([
                    {
                      orderItemId: ORDER_ITEM_1,
                      variantId: VARIANT_ID_RELEASED,
                      productId: PRODUCT_ID,
                      status: "RELEASED",
                      updatedAt: new Date("2026-12-01T12:05:00.000Z"),
                    },
                    {
                      orderItemId: ORDER_ITEM_1,
                      variantId: VARIANT_ID_ACTIVE,
                      productId: PRODUCT_ID,
                      status: "ACTIVE",
                      updatedAt: new Date("2026-12-01T12:00:00.000Z"),
                    },
                  ]),
                }),
              }),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const detail = await service.getOrderDetail(AUTH, ORDER_ID);

    expect(detail.order.itemsCount).toBe(2);
    expect(detail.order.totalUnits).toBe(3);
    expect(detail.items[0]?.productId).toBe(PRODUCT_ID);
    expect(detail.items[0]?.variantId).toBe(VARIANT_ID_ACTIVE);
    expect(detail.items[1]?.productId).toBeNull();
    expect(detail.items[1]?.variantId).toBeNull();
  });
});
