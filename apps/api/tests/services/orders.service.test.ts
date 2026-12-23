import { describe, expect, it, vi } from "vitest";
import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  OrderStatus,
  OrderStatusGroup,
  PaymentStatus,
} from "@openbase/contracts";
import type { AuthContext } from "@openbase/authorization";
import type { DbClient } from "@openbase/database";
import { BadRequestError } from "../../src/lib/errors/domain-errors";
import {
  createDrizzleOrdersService,
  decodeOrdersCursor,
  encodeOrdersCursor,
  resolveOrderEffectiveCreatedAt,
} from "../../src/services/orders.service";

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
  it("batch-aggregates itemsCount, totalUnits, primaryItem, and tab counts in listOrders without N+1 queries", async () => {
    const orderRow = {
      ...makeDbOrderRow(),
      metadata: {
        allegroBuyerLogin: "anna_allegro",
        allegroDeliveryMethod: "Allegro Paczkomat InPost",
        allegroMessageToSeller: "Proszę o szybką wysyłkę",
        allegroDispatchDeadline: "2026-12-02T14:00:00.000Z",
        allegroInvoiceRequired: true,
      },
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
                groupBy: vi.fn().mockResolvedValue([
                  { status: OrderStatus.PAID, count: 3 },
                  { status: OrderStatus.PACKED, count: 2 },
                  { status: OrderStatus.NEW, count: 1 },
                  { status: OrderStatus.DISPATCHED, count: 4 },
                  { status: OrderStatus.CANCELLED, count: 1 },
                ]),
              }),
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
                orderBy: vi.fn().mockResolvedValue([
                  {
                    orderId: ORDER_ID,
                    name: "Kubek termiczny",
                    sku: "SKU-KUBEK",
                    quantity: 2,
                    unitPriceGross: "39.90",
                    imageUrl: "https://cdn.example.test/kubek.jpg",
                  },
                  {
                    orderId: ORDER_ID,
                    name: "Podkładka pod mysz",
                    sku: "SKU-MAT",
                    quantity: 3,
                    unitPriceGross: "23.40",
                    imageUrl: null,
                  },
                ]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                {
                  sku: "SKU-MAT",
                  variantImageUrl: "https://cdn.example.test/mat.jpg",
                  productImageUrl: null,
                },
              ]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const result = await service.listOrders(AUTH, { limit: 50 });

    expect(mockDb.select).toHaveBeenCalledTimes(5);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.itemsCount).toBe(2);
    expect(result.data[0]?.totalUnits).toBe(5);
    expect(result.data[0]?.primaryItem).toEqual({
      name: "Kubek termiczny",
      sku: "SKU-KUBEK",
      quantity: 2,
      unitPriceGross: "39.90",
      imageUrl: "https://cdn.example.test/kubek.jpg",
    });
    expect(result.data[0]?.itemsPreview).toEqual([
      {
        name: "Kubek termiczny",
        sku: "SKU-KUBEK",
        quantity: 2,
        unitPriceGross: "39.90",
        imageUrl: "https://cdn.example.test/kubek.jpg",
      },
      {
        name: "Podkładka pod mysz",
        sku: "SKU-MAT",
        quantity: 3,
        unitPriceGross: "23.40",
        imageUrl: "https://cdn.example.test/mat.jpg",
      },
    ]);
    expect(result.data[0]?.buyerLogin).toBe("anna_allegro");
    expect(result.data[0]?.deliveryMethod).toBe("Allegro Paczkomat InPost");
    expect(result.data[0]?.hasBuyerMessage).toBe(true);
    expect(result.data[0]?.hasInvoiceRequest).toBe(true);
    expect(result.data[0]?.dispatchDeadline).toBe("2026-12-02T14:00:00.000Z");
    expect(result.counts).toEqual({
      all: 11,
      toShip: 5,
      unpaid: 1,
      dispatched: 4,
      delivered: 0,
      cancelledReturned: 1,
    });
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
                groupBy: vi.fn().mockResolvedValue([]),
              }),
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
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockResolvedValue([]),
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

  it("resolves human-readable actorName in getOrderDetail status history", async () => {
    const orderRow = makeDbOrderRow();
    const createdAt = new Date("2026-12-01T12:00:00.000Z");
    const operatorUuid = "550e8400-e29b-41d4-a716-446655440099";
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
              where: vi.fn().mockResolvedValue([]),
            }),
          };
        }
        if (selectCall === 3) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([
                  {
                    id: "550e8400-e29b-41d4-a716-446655440088",
                    orderId: ORDER_ID,
                    accountId: AUTH.accountId,
                    previousStatus: OrderStatus.PAID,
                    newStatus: OrderStatus.PACKED,
                    actorId: operatorUuid,
                    actorType: "USER",
                    reason: "Spakowane",
                    correlationId: "corr-1",
                    createdAt,
                  },
                ]),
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
        if (selectCall === 5) {
          return {
            from: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                innerJoin: vi.fn().mockReturnValue({
                  where: vi.fn().mockReturnValue({
                    orderBy: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              {
                id: operatorUuid,
                name: "Maria Nowak",
                email: "maria@example.test",
              },
            ]),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const detail = await service.getOrderDetail(AUTH, ORDER_ID);

    expect(detail.statusHistory[0]?.actorName).toBe("Maria Nowak");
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
        if (selectCall === 5) {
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
        }
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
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

  it("resolves missing item imageUrl in getOrderDetail from marketplace_offers and product_variants/products", async () => {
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
                  sku: "SKU-OFFER",
                  ean: null,
                  name: "Skittles Fruits",
                  imageUrl: null,
                  quantity: 1,
                  unitPriceGross: "7.90",
                  vatRate: "23.00",
                  metadata: { externalOfferId: "19199627970" },
                  createdAt,
                },
                {
                  id: ORDER_ITEM_2,
                  orderId: ORDER_ID,
                  sku: "SKU-CATALOG",
                  ean: null,
                  name: "Skittles Crazy Sours",
                  imageUrl: null,
                  quantity: 1,
                  unitPriceGross: "7.90",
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
        if (selectCall === 5) {
          return {
            from: vi.fn().mockReturnValue({
              innerJoin: vi.fn().mockReturnValue({
                innerJoin: vi.fn().mockReturnValue({
                  where: vi.fn().mockReturnValue({
                    orderBy: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }),
            }),
          };
        }
        if (selectCall === 6) {
          // marketplaceOffers fallback
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                {
                  integrationId: orderRow.integrationId,
                  externalOfferId: "19199627970",
                  imageUrl: "https://cdn.example.test/skittles-fruits.jpg",
                },
              ]),
            }),
          };
        }
        // productVariants + products fallback
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                {
                  sku: "SKU-CATALOG",
                  variantImageUrl: null,
                  productImageUrl:
                    "https://cdn.example.test/skittles-sours.jpg",
                },
              ]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const detail = await service.getOrderDetail(AUTH, ORDER_ID);

    expect(detail.items[0]?.imageUrl).toBe(
      "https://cdn.example.test/skittles-fruits.jpg",
    );
    expect(detail.items[1]?.imageUrl).toBe(
      "https://cdn.example.test/skittles-sours.jpg",
    );
    expect(detail.order.primaryItem?.imageUrl).toBe(
      "https://cdn.example.test/skittles-fruits.jpg",
    );
  });

  it("resolves missing primaryItem imageUrl in listOrders from marketplace_offers", async () => {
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
                groupBy: vi
                  .fn()
                  .mockResolvedValue([{ status: OrderStatus.PAID, count: 1 }]),
              }),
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
                orderBy: vi.fn().mockResolvedValue([
                  {
                    orderId: ORDER_ID,
                    name: "Skittles Fruits",
                    sku: "19199627970",
                    quantity: 2,
                    imageUrl: null,
                    metadata: { allegroOfferId: "19199627970" },
                  },
                ]),
              }),
            }),
          };
        }
        if (selectCall === 5) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([
                {
                  integrationId: orderRow.integrationId,
                  externalOfferId: "19199627970",
                  imageUrl: "https://cdn.example.test/skittles-list.jpg",
                },
              ]),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleOrdersService(mockDb as unknown as DbClient);
    const result = await service.listOrders(AUTH, { limit: 25 });

    expect(result.data[0]?.primaryItem?.imageUrl).toBe(
      "https://cdn.example.test/skittles-list.jpg",
    );
  });
});

type DbOrderRow = ReturnType<typeof makeDbOrderRow>;

function makeCustomDbOrderRow(
  overrides: Partial<DbOrderRow> & { id: string; externalOrderId: string },
): DbOrderRow {
  return {
    ...makeDbOrderRow(),
    ...overrides,
  };
}

/**
 * In-memory PostgreSQL query runner for `listOrders` that compiles the real
 * Drizzle `where` and `orderBy` ASTs via `PgDialect`, asserts the expected
 * SQL clauses, and evaluates effective-timestamp ordering, date bounds, and
 * keyset cursor predicates identically to PostgreSQL.
 */
function createQueryingOrdersMockDb(dataset: readonly DbOrderRow[]) {
  const dialect = new PgDialect();
  const capturedQueries: Array<{
    whereSql: string;
    whereParams: unknown[];
    orderBySql: string[];
  }> = [];

  const mockDb = {
    select: vi.fn().mockImplementation((fields?: unknown) => {
      // Enrichment & count queries (pass explicit select field objects)
      if (fields && typeof fields === "object" && !("cursorTime" in fields)) {
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              groupBy: vi.fn().mockResolvedValue([]),
              orderBy: vi.fn().mockResolvedValue([]),
            }),
          }),
        };
      }

      return {
        from: vi.fn().mockImplementation((table: unknown) => {
          // Enrichment query #2: shipments (no `.limit(...)`)
          const tableName =
            typeof table === "object" && table !== null
              ? String(
                  (table as Record<symbol, unknown>)[
                    Symbol.for("drizzle:Name")
                  ] ?? "",
                )
              : "";
          if (tableName === "shipments") {
            return {
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([]),
              }),
            };
          }

          // Primary query #1: orders list
          return {
            where: vi.fn().mockImplementation((whereExpr: SQL) => ({
              orderBy: vi.fn().mockImplementation((...orderByExprs: SQL[]) => ({
                limit: vi.fn().mockImplementation(async (limitNum: number) => {
                  const compiledWhere = dialect.sqlToQuery(whereExpr);
                  const compiledOrderBy = orderByExprs.map(
                    (expr) => dialect.sqlToQuery(expr).sql,
                  );
                  capturedQueries.push({
                    whereSql: compiledWhere.sql,
                    whereParams: compiledWhere.params,
                    orderBySql: compiledOrderBy,
                  });

                  // Extract bound parameter values directly from the compiled SQL
                  const paramAt = (sqlFragment: string, pattern: RegExp) => {
                    const match = pattern.exec(sqlFragment);
                    if (!match?.[1]) return undefined;
                    const idx = Number(match[1]) - 1;
                    return compiledWhere.params[idx];
                  };

                  const fromParam = paramAt(
                    compiledWhere.sql,
                    /COALESCE\("orders"\."external_created_at", "orders"\."created_at"\) >= \$(\d+)::timestamptz/,
                  );
                  const toParam = paramAt(
                    compiledWhere.sql,
                    /COALESCE\("orders"\."external_created_at", "orders"\."created_at"\) <= \$(\d+)::timestamptz/,
                  );
                  const cursorLtParam = paramAt(
                    compiledWhere.sql,
                    /COALESCE\("orders"\."external_created_at", "orders"\."created_at"\) < \$(\d+)::timestamptz/,
                  );
                  const cursorEqParam = paramAt(
                    compiledWhere.sql,
                    /COALESCE\("orders"\."external_created_at", "orders"\."created_at"\) = \$(\d+)::timestamptz/,
                  );
                  const cursorIdParam = paramAt(
                    compiledWhere.sql,
                    /"orders"\."id" < \$(\d+)/,
                  );

                  const fromMs =
                    typeof fromParam === "string"
                      ? new Date(fromParam).getTime()
                      : undefined;
                  const toMs =
                    typeof toParam === "string"
                      ? new Date(toParam).getTime()
                      : undefined;
                  const cursorLtMs =
                    typeof cursorLtParam === "string"
                      ? new Date(cursorLtParam).getTime()
                      : undefined;
                  const cursorEqMs =
                    typeof cursorEqParam === "string"
                      ? new Date(cursorEqParam).getTime()
                      : undefined;
                  const cursorId =
                    typeof cursorIdParam === "string"
                      ? cursorIdParam
                      : undefined;

                  const filtered = dataset.filter((row) => {
                    if (row.accountId !== AUTH.accountId || row.deletedAt) {
                      return false;
                    }
                    const effectiveMs =
                      resolveOrderEffectiveCreatedAt(row).getTime();

                    if (fromMs !== undefined && effectiveMs < fromMs) {
                      return false;
                    }
                    if (toMs !== undefined && effectiveMs > toMs) {
                      return false;
                    }
                    if (
                      cursorLtMs !== undefined &&
                      cursorEqMs !== undefined &&
                      cursorId !== undefined
                    ) {
                      const matchesCursor =
                        effectiveMs < cursorLtMs ||
                        (effectiveMs === cursorEqMs &&
                          row.id.toLowerCase() < cursorId.toLowerCase());
                      if (!matchesCursor) {
                        return false;
                      }
                    }
                    return true;
                  });

                  const sorted = [...filtered].sort((a, b) => {
                    const diff =
                      resolveOrderEffectiveCreatedAt(b).getTime() -
                      resolveOrderEffectiveCreatedAt(a).getTime();
                    if (diff !== 0) {
                      return diff;
                    }
                    const aId = a.id.toLowerCase();
                    const bId = b.id.toLowerCase();
                    return bId > aId ? 1 : bId < aId ? -1 : 0;
                  });

                  return sorted.slice(0, limitNum);
                }),
              })),
            })),
          };
        }),
      };
    }),
  };

  return { mockDb: mockDb as unknown as DbClient, capturedQueries, dialect };
}

describe("createDrizzleOrdersService newest-first sorting, keyset pagination, and date filtering", () => {
  const dataset: readonly DbOrderRow[] = [
    // Intentionally scrambled insertion order (older marketplace orders synced later)
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-000000000001",
      externalOrderId: "ORD-OLDEST",
      externalCreatedAt: new Date("2026-11-01T00:00:00.000Z"),
      createdAt: new Date("2026-12-05T03:00:00.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-000000000002",
      externalOrderId: "ORD-OLDER-SYNCED-LATE",
      externalCreatedAt: new Date("2026-11-25T08:00:00.000Z"),
      createdAt: new Date("2026-12-05T02:00:00.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-00000000000a",
      externalOrderId: "ORD-TIE-A",
      externalCreatedAt: new Date("2026-12-03T12:00:00.000Z"),
      createdAt: new Date("2026-12-05T01:00:05.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-00000000000b",
      externalOrderId: "ORD-TIE-B-NULL-EXTERNAL",
      externalCreatedAt: null,
      createdAt: new Date("2026-12-03T12:00:00.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-00000000000c",
      externalOrderId: "ORD-TIE-C",
      externalCreatedAt: new Date("2026-12-03T12:00:00.000Z"),
      createdAt: new Date("2026-12-05T01:00:01.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-000000000005",
      externalOrderId: "ORD-MID-FALLBACK",
      externalCreatedAt: null,
      createdAt: new Date("2026-12-02T09:00:00.000Z"),
    }),
    makeCustomDbOrderRow({
      id: "01900000-0000-7000-8000-000000000009",
      externalOrderId: "ORD-NEWEST",
      externalCreatedAt: new Date("2026-12-04T15:00:00.000Z"),
      createdAt: new Date("2026-12-05T01:00:00.000Z"),
    }),
  ];

  it("preserves PostgreSQL microseconds in the cursor predicate", async () => {
    const { mockDb, capturedQueries } = createQueryingOrdersMockDb(dataset);
    const service = createDrizzleOrdersService(mockDb);
    const timestamp = "2026-12-03T12:00:00.123456Z";
    const cursor = encodeOrdersCursor(
      timestamp,
      "01900000-0000-7000-8000-00000000000c",
    );
    await service.listOrders(AUTH, { limit: 2, cursor });
    expect(capturedQueries[0]?.whereParams).toContain(timestamp);
  });

  it("compiles COALESCE(external_created_at, created_at) DESC, id DESC order, cursor predicate, and date filters", async () => {
    const { mockDb, capturedQueries } = createQueryingOrdersMockDb(dataset);
    const service = createDrizzleOrdersService(mockDb);
    const cursor = encodeOrdersCursor(
      new Date("2026-12-03T12:00:00.000Z"),
      "01900000-0000-7000-8000-00000000000c",
    );

    await service.listOrders(AUTH, {
      limit: 2,
      cursor,
      createdFrom: "2026-11-10",
      createdTo: "2026-12-04",
    });

    expect(capturedQueries).toHaveLength(1);
    const query = capturedQueries[0];
    expect(query).toBeDefined();
    if (!query) return;

    expect(query.orderBySql).toEqual([
      'COALESCE("orders"."external_created_at", "orders"."created_at") desc',
      '"orders"."id" desc',
    ]);
    expect(query.whereSql).toContain(
      'COALESCE("orders"."external_created_at", "orders"."created_at") >= $',
    );
    expect(query.whereSql).toContain(
      'COALESCE("orders"."external_created_at", "orders"."created_at") <= $',
    );
    expect(query.whereSql).toContain(
      'COALESCE("orders"."external_created_at", "orders"."created_at") < $',
    );
    expect(query.whereSql).toContain(
      'COALESCE("orders"."external_created_at", "orders"."created_at") = $',
    );
    expect(query.whereSql).toContain('"orders"."id" < $');
    expect(query.whereParams).toContain("2026-11-10T00:00:00.000Z");
    expect(query.whereParams).toContain("2026-12-04T23:59:59.999Z");
    expect(query.whereParams).toContain("2026-12-03T12:00:00.000Z");
    expect(query.whereParams).toContain("01900000-0000-7000-8000-00000000000c");
  });

  it("filters by statusGroup TO_SHIP as PAID + PACKED and searches buyer login, phone, tracking, product, and SKU", async () => {
    const { mockDb, capturedQueries } = createQueryingOrdersMockDb(dataset);
    const service = createDrizzleOrdersService(mockDb);

    await service.listOrders(AUTH, {
      limit: 10,
      statusGroup: OrderStatusGroup.TO_SHIP,
      search: "anna_allegro",
    });

    const query = capturedQueries[0];
    expect(query).toBeDefined();
    if (!query) return;

    expect(query.whereSql).toContain('"orders"."status" in ($');
    expect(query.whereParams).toContain(OrderStatus.PAID);
    expect(query.whereParams).toContain(OrderStatus.PACKED);
    expect(query.whereParams).not.toContain(OrderStatus.NEW);
    expect(query.whereSql).toContain("allegroBuyerLogin");
    expect(query.whereSql).toContain('"customer_phone"');
    expect(query.whereSql).toContain('"tracking_number"');
    expect(query.whereSql).toContain('"order_items"."sku"');
    expect(query.whereSql).toContain('"order_items"."name"');
    expect(query.whereParams).toContain("%anna\\_allegro%");
  });

  it("paginates across identical effective timestamps and null fallbacks without duplicates or missing records", async () => {
    const { mockDb } = createQueryingOrdersMockDb(dataset);
    const service = createDrizzleOrdersService(mockDb);

    const collectedIds: string[] = [];
    const collectedExternalIds: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 10; page += 1) {
      const response = await service.listOrders(AUTH, {
        limit: 2,
        ...(cursor ? { cursor } : {}),
      });
      pageSizes.push(response.data.length);
      for (const item of response.data) {
        collectedIds.push(item.id);
        collectedExternalIds.push(item.externalOrderId);
      }

      if (page === 0) {
        expect(response.pageInfo.hasMore).toBe(true);
        expect(response.pageInfo.nextCursor).toBeTruthy();
        if (response.pageInfo.nextCursor) {
          const decoded = decodeOrdersCursor(response.pageInfo.nextCursor);
          expect(decoded).toEqual({
            createdAt: new Date("2026-12-03T12:00:00.000Z"),
            id: "01900000-0000-7000-8000-00000000000c",
          });
        }
      }

      if (!response.pageInfo.hasMore) {
        expect(response.pageInfo.nextCursor).toBeNull();
        break;
      }
      cursor = response.pageInfo.nextCursor ?? undefined;
    }

    expect(pageSizes).toEqual([2, 2, 2, 1]);
    expect(new Set(collectedIds).size).toBe(dataset.length);
    expect(collectedExternalIds).toEqual([
      "ORD-NEWEST",
      "ORD-TIE-C",
      "ORD-TIE-B-NULL-EXTERNAL",
      "ORD-TIE-A",
      "ORD-MID-FALLBACK",
      "ORD-OLDER-SYNCED-LATE",
      "ORD-OLDEST",
    ]);
  });

  it("filters createdFrom and createdTo against effective creation timestamp with inclusive day and ISO bounds", async () => {
    const { mockDb } = createQueryingOrdersMockDb(dataset);
    const service = createDrizzleOrdersService(mockDb);

    const dayRangeResult = await service.listOrders(AUTH, {
      limit: 50,
      createdFrom: "2026-12-02",
      createdTo: "2026-12-03",
    });

    expect(dayRangeResult.data.map((o) => o.externalOrderId)).toEqual([
      "ORD-TIE-C",
      "ORD-TIE-B-NULL-EXTERNAL",
      "ORD-TIE-A",
      "ORD-MID-FALLBACK",
    ]);

    const exactInstantResult = await service.listOrders(AUTH, {
      limit: 50,
      createdFrom: "2026-12-03T12:00:00.000Z",
      createdTo: "2026-12-03T12:00:00.000Z",
    });

    expect(exactInstantResult.data.map((o) => o.externalOrderId)).toEqual([
      "ORD-TIE-C",
      "ORD-TIE-B-NULL-EXTERNAL",
      "ORD-TIE-A",
    ]);

    await expect(
      service.listOrders(AUTH, { createdFrom: "not-a-valid-date" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("does not restore inventory levels or touch inventory tables when marking an order RETURNED", async () => {
    const dispatchedRow = {
      ...makeDbOrderRow(),
      status: OrderStatus.DISPATCHED,
    };
    const returnedRow = {
      ...dispatchedRow,
      status: OrderStatus.RETURNED,
    };
    const txSelect = vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          for: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([dispatchedRow]),
          }),
        }),
      }),
    });
    const txUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([returnedRow]),
        }),
      }),
    });
    const txInsert = vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue([]),
    });

    const mockDb = {
      transaction: vi
        .fn()
        .mockImplementation(
          async (
            cb: (tx: {
              select: typeof txSelect;
              update: typeof txUpdate;
              insert: typeof txInsert;
            }) => Promise<unknown>,
          ) => cb({ select: txSelect, update: txUpdate, insert: txInsert }),
        ),
    } as unknown as DbClient;

    const service = createDrizzleOrdersService(mockDb);
    const updated = await service.updateOrderStatus(AUTH, ORDER_ID, {
      status: OrderStatus.RETURNED,
      reason: "Customer return registered",
    });

    expect(updated.status).toBe(OrderStatus.RETURNED);
    // Only the initial order SELECT FOR UPDATE runs — zero inventory_reservations / inventory_levels queries
    expect(txSelect).toHaveBeenCalledTimes(1);
    expect(txUpdate).toHaveBeenCalledTimes(1);
    // order_status_history + audit_logs + outbox_events only (no inventory_movements)
    expect(txInsert).toHaveBeenCalledTimes(3);
  });
});
