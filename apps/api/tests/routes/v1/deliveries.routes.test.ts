import { describe, expect, it, vi } from "vitest";
import type { InventoryService } from "../../../src/services/inventory.service";
import type { DeliveriesService } from "../../../src/services/deliveries/deliveries.service";
import { createJwtTestContext } from "./test-helpers";

const ACCOUNT_ID = "550e8400-e29b-41d4-a716-446655440000";
const DELIVERY_ID = "550e8400-e29b-41d4-a716-446655440021";
const VARIANT_ID = "550e8400-e29b-41d4-a716-446655440011";
const PRODUCT_ID = "550e8400-e29b-41d4-a716-446655440001";
const ITEM_ID = "550e8400-e29b-41d4-a716-446655440031";

const sampleDetail = {
  id: DELIVERY_ID,
  accountId: ACCOUNT_ID,
  number: "PZ/2026/0001",
  supplierName: "Wholesale ABC",
  externalDocumentNumber: "FV/2026/12",
  receivedAt: "2026-12-20T10:00:00.000Z",
  notes: "Delivered in good shape",
  itemsCount: 1,
  totalQuantity: 10,
  consumedQuantity: 0,
  totalPurchaseGross: "150.00",
  currency: "PLN",
  items: [
    {
      id: ITEM_ID,
      deliveryId: DELIVERY_ID,
      variantId: VARIANT_ID,
      productId: PRODUCT_ID,
      productName: "Mug",
      variantName: "White",
      sku: "MUG-WHT",
      ean: null,
      imageUrl: null,
      lotId: null,
      quantity: 10,
      consumedQuantity: 0,
      remainingQuantity: 10,
      currentOnHand: 10,
      expiresAt: "2027-06-30",
      unitPurchasePriceGross: "15.00",
      currency: "PLN",
      sortOrder: 0,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  ],
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

describe("Deliveries /api/v1/deliveries routes", () => {
  it("enforces inventory:write for mutations and serves list, suppliers, prefill, detail, create, update, and delete", async () => {
    const ctx = await createJwtTestContext();
    const service: DeliveriesService = {
      listDeliveries: vi.fn().mockResolvedValue({
        data: [
          {
            id: sampleDetail.id,
            accountId: sampleDetail.accountId,
            number: sampleDetail.number,
            supplierName: sampleDetail.supplierName,
            externalDocumentNumber: sampleDetail.externalDocumentNumber,
            receivedAt: sampleDetail.receivedAt,
            notes: sampleDetail.notes,
            itemsCount: 1,
            totalQuantity: 10,
            consumedQuantity: 0,
            totalPurchaseGross: "150.00",
            currency: "PLN",
            previewItems: [
              {
                productName: "Mug",
                variantName: "White",
                sku: "MUG-WHT",
                imageUrl: null,
                quantity: 10,
              },
            ],
            createdAt: sampleDetail.createdAt,
            updatedAt: sampleDetail.updatedAt,
          },
        ],
        pageInfo: { hasMore: false, nextCursor: null, limit: 50 },
      }),
      listSuppliers: vi.fn().mockResolvedValue({ data: ["Wholesale ABC"] }),
      prefillVariants: vi.fn().mockResolvedValue({
        data: [
          {
            variantId: VARIANT_ID,
            productId: PRODUCT_ID,
            productName: "Mug",
            variantName: "White",
            sku: "MUG-WHT",
            ean: null,
            imageUrl: null,
            onHand: 4,
            reserved: 0,
            sellable: 4,
            purchasePriceGross: "15.00",
            currency: "PLN",
          },
        ],
      }),
      getDelivery: vi.fn().mockResolvedValue(sampleDetail),
      createDelivery: vi.fn().mockResolvedValue(sampleDetail),
      updateDelivery: vi.fn().mockResolvedValue(sampleDetail),
      deleteDelivery: vi.fn().mockResolvedValue(undefined),
    };

    const app = await ctx.createApp({ deliveries: service });

    const pickerToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      role: "warehouse_picker",
      scopes: ["inventory:read"],
    });
    const managerToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      role: "manager",
      scopes: ["inventory:read", "inventory:write"],
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/deliveries",
      headers: { authorization: `Bearer ${pickerToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data[0].number).toBe("PZ/2026/0001");

    const pickerCreate = await app.inject({
      method: "POST",
      url: "/api/v1/deliveries",
      headers: { authorization: `Bearer ${pickerToken}` },
      payload: {
        items: [{ variantId: VARIANT_ID, quantity: 10 }],
      },
    });
    expect(pickerCreate.statusCode).toBe(403);

    const pickerUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${pickerToken}` },
      payload: {
        expectedUpdatedAt: sampleDetail.updatedAt,
        items: [{ id: ITEM_ID, variantId: VARIANT_ID, quantity: 12 }],
      },
    });
    expect(pickerUpdate.statusCode).toBe(403);

    const pickerDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${pickerToken}` },
    });
    expect(pickerDelete.statusCode).toBe(403);

    const suppliersRes = await app.inject({
      method: "GET",
      url: "/api/v1/deliveries/suppliers",
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(suppliersRes.statusCode).toBe(200);
    expect(suppliersRes.json().data).toEqual(["Wholesale ABC"]);

    const prefillRes = await app.inject({
      method: "GET",
      url: `/api/v1/deliveries/prefill?productIds=${PRODUCT_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(prefillRes.statusCode).toBe(200);
    expect(prefillRes.json().data[0].variantId).toBe(VARIANT_ID);

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().id).toBe(DELIVERY_ID);

    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/deliveries",
      headers: {
        authorization: `Bearer ${managerToken}`,
        "idempotency-key": "idem-deliv-1",
      },
      payload: {
        supplierName: "Wholesale ABC",
        items: [{ variantId: VARIANT_ID, quantity: 10 }],
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(service.createDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ supplierName: "Wholesale ABC" }),
      "idem-deliv-1",
    );

    const updateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        expectedUpdatedAt: sampleDetail.updatedAt,
        items: [{ id: ITEM_ID, variantId: VARIANT_ID, quantity: 12 }],
      },
    });
    expect(updateRes.statusCode).toBe(200);

    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(deleteRes.statusCode).toBe(204);

    await app.close();
  });

  it("enforces inventory:write on PATCH /api/v1/inventory/lots/:id", async () => {
    const LOT_ID = "550e8400-e29b-41d4-a716-446655440041";
    const ctx = await createJwtTestContext();
    const updateInventoryLot = vi.fn().mockResolvedValue({
      id: LOT_ID,
      accountId: ACCOUNT_ID,
      variantId: VARIANT_ID,
      sourceMovementId: null,
      deliveryId: DELIVERY_ID,
      deliveryItemId: ITEM_ID,
      deliveryNumber: "PZ/2026/0001",
      isInherited: false,
      receivedAt: "2026-12-20T10:00:00.000Z",
      expiresAt: "2027-08-15",
      initialQuantity: 10,
      remainingQuantity: 10,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T11:00:00.000Z",
    });

    const inventoryService = {
      updateInventoryLot,
    } as unknown as InventoryService;

    const app = await ctx.createApp({ inventory: inventoryService });

    const pickerToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      role: "warehouse_picker",
      scopes: ["inventory:read"],
    });
    const managerToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      role: "manager",
      scopes: ["inventory:read", "inventory:write"],
    });

    const denied = await app.inject({
      method: "PATCH",
      url: `/api/v1/inventory/lots/${LOT_ID}`,
      headers: { authorization: `Bearer ${pickerToken}` },
      payload: { expiresAt: "2027-08-15" },
    });
    expect(denied.statusCode).toBe(403);

    const ok = await app.inject({
      method: "PATCH",
      url: `/api/v1/inventory/lots/${LOT_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { expiresAt: "2027-08-15" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().expiresAt).toBe("2027-08-15");
    expect(updateInventoryLot).toHaveBeenCalledWith(expect.anything(), LOT_ID, {
      expiresAt: "2027-08-15",
    });

    await app.close();
  });

  it("rejects delivery quantities exceeding PostgreSQL int32 max with 400", async () => {
    const ctx = await createJwtTestContext();
    const service = {
      createDelivery: vi.fn(),
      updateDelivery: vi.fn(),
    } as unknown as DeliveriesService;
    const app = await ctx.createApp({ deliveries: service });
    const managerToken = await ctx.signUserToken({
      accountId: ACCOUNT_ID,
      role: "manager",
      scopes: ["inventory:read", "inventory:write"],
    });

    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/deliveries",
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        items: [{ variantId: VARIANT_ID, quantity: 2147483648 }],
      },
    });
    expect(createRes.statusCode).toBe(400);

    const updateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/deliveries/${DELIVERY_ID}`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        expectedUpdatedAt: sampleDetail.updatedAt,
        items: [{ id: ITEM_ID, variantId: VARIANT_ID, quantity: 2147483648 }],
      },
    });
    expect(updateRes.statusCode).toBe(400);

    await app.close();
  });
});
