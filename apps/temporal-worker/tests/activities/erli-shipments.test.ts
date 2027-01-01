import { describe, expect, it, vi } from "vitest";
import { LabelFormat, OrderStatus } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { registerErliPlugins } from "@openbase/integration-erli";
import {
  IntegrationRegistry,
  type CourierAdapter,
} from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import {
  cancelCourierShipment,
  createCourierShipment,
  updateMarketplaceFulfillment,
} from "../../src/activities/shipments";
import { syncCarrierTrackingBatch } from "../../src/activities/tracking/carrier-tracking";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000001";
const ORDER_ID = "01900000-0000-7000-8000-000000000010";
const ERLI_MP_ID = "01900000-0000-7000-8000-000000000020";
const ERLI_SHIP_ID = "01900000-0000-7000-8000-000000000030";
const INPOST_ID = "01900000-0000-7000-8000-000000000040";

const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

function makeErliMarketplace() {
  return {
    id: ERLI_MP_ID,
    accountId: ACCOUNT_ID,
    type: "MARKETPLACE",
    provider: "ERLI",
    status: "ACTIVE",
    parentIntegrationId: null,
    encryptedCredentials: VAULT.encrypt({ apiKey: "erli-key" }),
    config: {},
  };
}

function makeErliShipping() {
  return {
    id: ERLI_SHIP_ID,
    accountId: ACCOUNT_ID,
    type: "COURIER",
    provider: "ERLI_SHIPPING",
    status: "ACTIVE",
    parentIntegrationId: ERLI_MP_ID,
    encryptedCredentials: VAULT.encrypt({ mode: "LINKED_MARKETPLACE" }),
    config: { defaultPostingPointId: "7" },
  };
}

function makeOrder(deliveryMethodId: string, status = "PACKED") {
  return {
    id: ORDER_ID,
    accountId: ACCOUNT_ID,
    integrationId: ERLI_MP_ID,
    externalOrderId: "260101x5555",
    status,
    paymentStatus: "PAID",
    customerName: "Jan Kowalski",
    customerEmail: "jan@example.test",
    customerPhone: "+48600100200",
    deliveryAddress: {
      name: "Jan Kowalski",
      street: "Prosta",
      buildingNumber: "10",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    },
    pickupPointId: null,
    totalGross: "120.00",
    currency: "PLN",
    metadata: { deliveryMethodId },
  };
}

function makeDb(rowsBySelect: unknown[][]): {
  db: DbClient;
  updatedSets: unknown[];
} {
  let selectIdx = 0;
  const updatedSets: unknown[] = [];

  const db = {
    select: vi.fn(() => {
      const idx = selectIdx++;
      const rows = rowsBySelect[idx] ?? [];
      const chain: Record<string, unknown> = {};
      const resolved = Promise.resolve(rows);
      chain["from"] = vi.fn(() => chain);
      chain["innerJoin"] = vi.fn(() => chain);
      chain["where"] = vi.fn(() => chain);
      chain["orderBy"] = vi.fn(() => chain);
      chain["limit"] = vi.fn(async () => rows);
      chain["then"] = resolved.then.bind(resolved);
      chain["catch"] = resolved.catch.bind(resolved);
      return chain;
    }),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: "ship-rec-1" }]),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((vals: unknown) => {
        updatedSets.push(vals);
        return {
          where: vi.fn(async () => []),
        };
      }),
    })),
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      let txSelectIdx = 0;
      const tx = {
        select: vi.fn(() => {
          const rows =
            txSelectIdx++ === 0
              ? [{ id: ORDER_ID, status: OrderStatus.DISPATCHED }]
              : [
                  {
                    id: "ship-row-1",
                    status: "DELIVERED",
                    cancelledAt: null,
                  },
                ];
          const chain: Record<string, unknown> = {};
          const resolved = Promise.resolve(rows);
          chain["from"] = vi.fn(() => chain);
          chain["where"] = vi.fn(() => chain);
          chain["for"] = vi.fn(() => chain);
          chain["limit"] = vi.fn(async () => rows);
          chain["then"] = resolved.then.bind(resolved);
          return chain;
        }),
        insert: vi.fn(() => ({
          values: vi.fn(async () => []),
        })),
        update: vi.fn(() => ({
          set: vi.fn((vals: unknown) => {
            updatedSets.push(vals);
            const whereRes = Promise.resolve([]);
            return {
              where: vi.fn(() =>
                Object.assign(whereRes, {
                  returning: vi.fn(async () => [{ id: "ship-row-1" }]),
                }),
              ),
            };
          }),
        })),
      };
      return fn(tx);
    }),
  };

  return { db: db as unknown as DbClient, updatedSets };
}

describe("Temporal ERLI_SHIPPING & ERLI_EXISTING activities", () => {
  it("reuses existing Erli parcel as ERLI_EXISTING and refuses to cancel it in compensation", async () => {
    const deleted: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deleted.push(url);
      }
      return new Response(
        JSON.stringify([
          {
            id: 901,
            type: "internal",
            orderId: "260101x5555",
            dimensions: { width: 100, height: 100, length: 100, weight: 1000 },
            status: "readyToSend",
            shipping: { typeId: "erliPaczkomat" },
            trackingNumber: "TRK-901",
            createdAt: "2027-01-01T10:00:00.000Z",
            updatedAt: "2027-01-01T10:00:00.000Z",
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const { db } = makeDb([
      [makeOrder("erliPaczkomat")],
      [],
      [],
      [makeErliMarketplace()],
    ]);

    const res = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "idem-1",
        dimensions: {
          lengthMm: 200,
          widthMm: 150,
          heightMm: 100,
          weightKg: 1.5,
        },
      },
    );

    expect(res.source).toBe("ERLI_EXISTING");
    expect(res.createdByOperation).toBe(false);
    expect(res.trackingNumber).toBe("TRK-901");

    await cancelCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        shipmentId: "901",
        source: "ERLI_EXISTING",
        createdByOperation: false,
      },
    );
    expect(deleted).toHaveLength(0);
  });

  it("auto-selects ERLI_SHIPPING only for Erli-brokered delivery methods and skips /shipping/external", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/shipping/parcels/_search")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/shipping/parcels/") && init?.method === "POST") {
        return new Response(
          JSON.stringify([
            {
              id: 777,
              type: "internal",
              orderId: "260101x5555",
              dimensions: {
                width: 150,
                height: 100,
                length: 200,
                weight: 1500,
              },
              status: "readyToSend",
              shipping: { typeId: "erliPaczkomat" },
              trackingNumber: "TRK-777",
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-01T10:00:00.000Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/orders/260101x5555/status")) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/orders/260101x5555")) {
        return new Response(
          JSON.stringify({
            id: "260101x5555",
            status: "purchased",
            items: [],
            delivery: {
              name: "ERLI Paczkomat",
              typeId: "erliPaczkomat",
              price: 0,
              cod: false,
            },
            totalPrice: 12000,
            currency: "PLN",
            market: "pl",
            sellerStatus: "readyToProcess",
            created: "2027-01-01T09:00:00.000Z",
            updated: "2027-01-01T09:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    // Brokered method -> auto-selects ERLI_SHIPPING
    const { db } = makeDb([
      [makeOrder("erliPaczkomat")],
      [],
      [],
      [makeErliMarketplace()],
      [makeErliShipping()],
      [makeErliMarketplace()],
    ]);

    const res = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "idem-2",
        dimensions: {
          lengthMm: 200,
          widthMm: 150,
          heightMm: 100,
          weightKg: 1.5,
        },
      },
    );
    expect(res.source).toBe("ERLI_SHIPPING");
    expect(res.createdByOperation).toBe(true);
    expect(res.shipmentId).toBe("777");

    // Non-Erli method -> falls through to direct courier (INPOST)
    const directCreate = vi.fn(async () => ({
      shipmentId: "inpost-1",
      trackingNumber: "INP-1",
      labelFormat: LabelFormat.PDF,
    }));
    const inpostStub: CourierAdapter = {
      id: "INPOST",
      name: "InPost",
      supportedFormats: [LabelFormat.PDF],
      validateCredentials: async () => true,
      searchPickupPoints: async () => [],
      createShipment: directCreate,
      cancelShipment: async () => {},
      getTrackingStatus: async () => ({
        trackingNumber: "INP-1",
        status: "CREATED",
        timestamp: new Date().toISOString(),
        isDelivered: false,
      }),
    };
    registry.registerCourier(inpostStub);

    const { db: dbDirect } = makeDb([
      [makeOrder("inPost")],
      [],
      [],
      [makeErliMarketplace()],
      [
        {
          id: INPOST_ID,
          accountId: ACCOUNT_ID,
          type: "COURIER",
          provider: "INPOST",
          status: "ACTIVE",
          encryptedCredentials: VAULT.encrypt({ token: "tok" }),
          config: {
            sandbox: true,
          },
        },
      ],
    ]);

    const directRes = await createCourierShipment(
      { db: dbDirect, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "idem-3",
        dimensions: {
          lengthMm: 200,
          widthMm: 150,
          heightMm: 100,
          weightKg: 1.5,
        },
      },
    );
    expect(directRes.source).toBe("DIRECT_COURIER");
    expect(directCreate).toHaveBeenCalledTimes(1);

    // updateMarketplaceFulfillment skips POST /shipping/external for ERLI_SHIPPING
    const { db: fulfillDb } = makeDb([
      [makeOrder("erliPaczkomat")],
      [makeErliMarketplace()],
    ]);
    await updateMarketplaceFulfillment(
      { db: fulfillDb, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        trackingNumber: "TRK-777",
        carrier: "INPOST",
        shipmentSource: "ERLI_SHIPPING",
      },
    );
    expect(calls.some((c) => c.includes("/shipping/external"))).toBe(false);
  });

  it("cancels ERLI_SHIPPING parcels using linkedMarketplaceIntegrationId from shipment metadata", async () => {
    const deleted: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === "DELETE") {
        deleted.push(String(input));
      }
      return new Response(
        JSON.stringify({
          id: 777,
          type: "internal",
          dimensions: { width: 100, height: 100, length: 100, weight: 1000 },
          status: "canceled",
          shipping: { typeId: "erliPaczkomat" },
          createdAt: "2027-01-01T10:00:00.000Z",
          updatedAt: "2027-01-01T10:00:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const { db, updatedSets } = makeDb([
      [makeOrder("erliPaczkomat")],
      [
        {
          metadata: {
            source: "ERLI_SHIPPING",
            linkedMarketplaceIntegrationId: ERLI_MP_ID,
          },
        },
      ],
      [makeErliMarketplace()],
    ]);

    await cancelCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        shipmentId: "777",
        source: "ERLI_SHIPPING",
        createdByOperation: true,
        createdShipmentIds: ["777"],
      },
    );

    expect(deleted).toEqual([
      "https://erli.pl/svc/shop-api/shipping/parcels/777",
    ]);
    expect(updatedSets.length).toBeGreaterThan(0);
  });

  it("batch-tracks Erli parcels and backfills PENDING tracking numbers", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify([
            {
              id: 777,
              type: "internal",
              orderId: "260101x5555",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "delivered",
              trackingNumber: "TRK-BACKFILLED",
              shipping: { typeId: "erliPaczkomat" },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-02T10:00:00.000Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const { db, updatedSets } = makeDb([
      [
        {
          id: "ship-row-1",
          accountId: ACCOUNT_ID,
          orderId: ORDER_ID,
          integrationId: ERLI_SHIP_ID,
          externalShipmentId: "777",
          carrier: "INPOST",
          trackingNumber: "PENDING",
          status: "CREATED",
          metadata: { source: "ERLI_SHIPPING" },
          orderIntegrationId: ERLI_MP_ID,
        },
      ],
      [makeErliShipping(), makeErliMarketplace()],
    ]);

    const result = await syncCarrierTrackingBatch(
      { db, vault: VAULT, registry },
      { accountId: ACCOUNT_ID },
    );

    expect(result.checkedShipments).toBe(1);
    expect(result.updatedShipments).toBe(1);
    expect(result.deliveredOrders).toBe(1);
    expect(
      updatedSets.some(
        (s) =>
          typeof s === "object" &&
          s !== null &&
          "trackingNumber" in s &&
          (s as { trackingNumber: string }).trackingNumber === "TRK-BACKFILLED",
      ),
    ).toBe(true);
    expect(
      updatedSets.some(
        (s) =>
          typeof s === "object" &&
          s !== null &&
          "status" in s &&
          (s as { status: string }).status === "DELIVERED",
      ),
    ).toBe(true);
  });

  it("propagates transient 5xx failures from existing-parcel lookup so Temporal retries", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      return new Response("upstream error", { status: 503 });
    });
    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const { db } = makeDb([
      [makeOrder("erliPaczkomat")],
      [],
      [],
      [makeErliMarketplace()],
    ]);

    await expect(
      createCourierShipment(
        { db, vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "idem-retry",
          dimensions: {
            lengthMm: 200,
            widthMm: 150,
            heightMm: 100,
            weightKg: 1.5,
          },
        },
      ),
    ).rejects.toThrow(/503/);
  });

  it("waits until all multi-parcel Erli items are delivered and backfills tracking even when status stays IN_TRANSIT", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify([
            {
              id: 777,
              type: "internal",
              orderId: "260101x5555",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "delivered",
              trackingNumber: "TRK-777-BACKFILL",
              shipping: { typeId: "erliPaczkomat" },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-02T10:00:00.000Z",
            },
            {
              id: 778,
              type: "internal",
              orderId: "260101x5555",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "onTheWay",
              trackingNumber: "TRK-778",
              shipping: { typeId: "erliPaczkomat" },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-02T10:00:00.000Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const { db, updatedSets } = makeDb([
      [
        {
          id: "ship-row-1",
          accountId: ACCOUNT_ID,
          orderId: ORDER_ID,
          integrationId: ERLI_SHIP_ID,
          externalShipmentId: "777",
          carrier: "INPOST",
          trackingNumber: "PENDING",
          status: "IN_TRANSIT",
          metadata: {
            source: "ERLI_SHIPPING",
            createdShipmentIds: ["777", "778"],
          },
          orderIntegrationId: ERLI_MP_ID,
        },
      ],
      [makeErliShipping(), makeErliMarketplace()],
    ]);

    const result = await syncCarrierTrackingBatch(
      { db, vault: VAULT, registry },
      { accountId: ACCOUNT_ID },
    );

    expect(result.checkedShipments).toBe(1);
    expect(result.deliveredOrders).toBe(0);
    expect(
      updatedSets.some(
        (s) =>
          typeof s === "object" &&
          s !== null &&
          "trackingNumber" in s &&
          (s as { trackingNumber: string }).trackingNumber ===
            "TRK-777-BACKFILL",
      ),
    ).toBe(true);
    expect(
      updatedSets.some(
        (s) =>
          typeof s === "object" &&
          s !== null &&
          "status" in s &&
          (s as { status: string }).status === "DELIVERED",
      ),
    ).toBe(false);
  });
});
