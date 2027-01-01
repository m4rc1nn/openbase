import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { PERMISSIONS, type AuthContext } from "@openbase/authorization";
import { LabelFormat, OrderStatus } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { registerErliPlugins } from "@openbase/integration-erli";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import { cancelOrderShipment } from "../../src/services/shipments/cancel";
import { fetchLiveShipmentLabel } from "../../src/services/shipments/fetch-live-label";
import { getShipmentTrackingStatus } from "../../src/services/shipments/tracking";
import { downloadProtocolPdfOperation } from "../../src/services/shipments/wza-operations";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000010";
const ORDER_ID = "01900000-0000-7000-8000-000000000020";
const ERLI_MP_ID = "01900000-0000-7000-8000-000000000030";
const ERLI_SHIP_ID = "01900000-0000-7000-8000-000000000040";
const SHIPMENT_ID = "01900000-0000-7000-8000-000000000050";

const AUTH: AuthContext = {
  actorId: "01900000-0000-7000-8000-000000000001",
  accountId: ACCOUNT_ID,
  actorType: "user",
  role: "admin",
  scopes: [...PERMISSIONS],
};

const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

async function createSamplePdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([283, 425]);
  page.drawText(text, { x: 20, y: 200, size: 12 });
  return Buffer.from(await doc.save());
}

function makeDbWithRows(rowsByCall: unknown[][]): DbClient {
  let selectIdx = 0;
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => {
          const rows = rowsByCall[selectIdx++] ?? [];
          const resultPromise = Promise.resolve(rows);
          return Object.assign(resultPromise, {
            limit: vi.fn(async () => rows),
            orderBy: vi.fn(() => {
              const ordered = Promise.resolve(rows);
              return Object.assign(ordered, {
                limit: vi.fn(async () => rows),
              });
            }),
          });
        }),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(async () => []),
      })),
    })),
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      let txSelectIdx = 0;
      const tx = {
        select: vi.fn(() => {
          const rows =
            txSelectIdx++ === 0
              ? [{ id: ORDER_ID, status: OrderStatus.DISPATCHED }]
              : [{ id: "ship-1", status: "DELIVERED", cancelledAt: null }];
          const chain: Record<string, unknown> = {};
          const resolved = Promise.resolve(rows);
          chain["from"] = vi.fn(() => chain);
          chain["where"] = vi.fn(() => chain);
          chain["for"] = vi.fn(() => chain);
          chain["limit"] = vi.fn(async () => rows);
          chain["then"] = resolved.then.bind(resolved);
          return chain;
        }),
        update: vi.fn(() => ({
          set: vi.fn(() => ({
            where: vi.fn(() =>
              Object.assign(Promise.resolve([]), {
                returning: vi.fn(async () => [{ id: "ship-1" }]),
              }),
            ),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn(async () => []),
        })),
      };
      return fn(tx);
    }),
  };
  return db as unknown as DbClient;
}

describe("API ERLI_SHIPPING label merge, cancel & protocol", () => {
  it("merges multi-parcel Erli PDF waybills into a single PDF stream", async () => {
    const pdf1 = await createSamplePdf("PARCEL-1");
    const pdf2 = await createSamplePdf("PARCEL-2");

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/shipping/parcels/_search")) {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              type: "internal",
              orderId: "260101x1",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "readyToSend",
              shipping: {
                typeId: "erliPaczkomat",
                waybills: ["https://cdn.erli.test/101.pdf"],
              },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-01T10:00:00.000Z",
            },
            {
              id: 102,
              type: "internal",
              orderId: "260101x1",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "readyToSend",
              shipping: {
                typeId: "erliPaczkomat",
                waybills: ["https://cdn.erli.test/102.pdf"],
              },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-01T10:00:00.000Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://cdn.erli.test/101.pdf") {
        return new Response(pdf1, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url === "https://cdn.erli.test/102.pdf") {
        return new Response(pdf2, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const erliShippingRow = {
      id: ERLI_SHIP_ID,
      accountId: ACCOUNT_ID,
      type: "COURIER",
      provider: "ERLI_SHIPPING",
      status: "ACTIVE",
      parentIntegrationId: ERLI_MP_ID,
      encryptedCredentials: VAULT.encrypt({ mode: "LINKED_MARKETPLACE" }),
      config: {},
    };
    const erliMpRow = {
      id: ERLI_MP_ID,
      accountId: ACCOUNT_ID,
      type: "MARKETPLACE",
      provider: "ERLI",
      status: "ACTIVE",
      encryptedCredentials: VAULT.encrypt({ apiKey: "erli-key" }),
      config: {},
    };

    const db = makeDbWithRows([[erliShippingRow], [erliMpRow]]);
    const label = await fetchLiveShipmentLabel({
      db,
      getVault: () => VAULT,
      registry,
      accountId: ACCOUNT_ID,
      shipmentRow: {
        id: SHIPMENT_ID,
        orderId: ORDER_ID,
        integrationId: ERLI_SHIP_ID,
        externalShipmentId: "101",
        carrier: "INPOST",
        labelFormat: "PDF",
        metadata: {
          source: "ERLI_SHIPPING",
          createdShipmentIds: ["101", "102"],
        },
      },
    });

    expect(label.format).toBe(LabelFormat.PDF);
    const mergedDoc = await PDFDocument.load(label.buffer);
    expect(mergedDoc.getPageCount()).toBe(2);
  });

  it("cancels all ERLI_SHIPPING parcel IDs and downloads pickup protocols", async () => {
    const deletedUrls: string[] = [];
    const protocolPdf = await createSamplePdf("PROTOCOL");

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deletedUrls.push(url);
        return new Response(
          JSON.stringify({
            id: 101,
            type: "internal",
            dimensions: { width: 100, height: 100, length: 100, weight: 1000 },
            status: "canceled",
            shipping: { typeId: "erliPaczkomat" },
            createdAt: "2027-01-01T10:00:00.000Z",
            updatedAt: "2027-01-01T10:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/shipping/pickupProtocols?parcelIds=101%2C102")) {
        return new Response(
          JSON.stringify({ url: "https://cdn.erli.test/protocol.pdf" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://cdn.erli.test/protocol.pdf") {
        return new Response(protocolPdf, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const erliShippingRow = {
      id: ERLI_SHIP_ID,
      accountId: ACCOUNT_ID,
      type: "COURIER",
      provider: "ERLI_SHIPPING",
      status: "ACTIVE",
      parentIntegrationId: ERLI_MP_ID,
      encryptedCredentials: VAULT.encrypt({ mode: "LINKED_MARKETPLACE" }),
      config: {},
    };
    const erliMpRow = {
      id: ERLI_MP_ID,
      accountId: ACCOUNT_ID,
      type: "MARKETPLACE",
      provider: "ERLI",
      status: "ACTIVE",
      encryptedCredentials: VAULT.encrypt({ apiKey: "erli-key" }),
      config: {},
    };
    const shipmentRow = {
      id: SHIPMENT_ID,
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: ERLI_SHIP_ID,
      externalShipmentId: "101",
      carrier: "INPOST",
      status: "CREATED",
      cancelledAt: null,
      metadata: {
        source: "ERLI_SHIPPING",
        createdShipmentIds: ["101", "102"],
      },
    };

    const cancelDb = makeDbWithRows([
      [{ id: ORDER_ID, status: OrderStatus.PACKED }],
      [shipmentRow],
      [erliShippingRow],
      [erliMpRow],
    ]);
    const cancelRes = await cancelOrderShipment(
      { db: cancelDb, getVault: () => VAULT, registry },
      AUTH,
      ORDER_ID,
    );
    expect(cancelRes.status).toBe("CANCELLED");
    expect(deletedUrls).toHaveLength(2);

    const protocolDb = makeDbWithRows([
      [shipmentRow],
      [erliShippingRow],
      [erliMpRow],
    ]);
    const protocolStream = await downloadProtocolPdfOperation(
      { db: protocolDb, getVault: () => VAULT, registry },
      AUTH,
      [ORDER_ID],
    );
    expect(protocolStream.contentType).toBe("application/pdf");
    expect(protocolStream.contentLength).toBeGreaterThan(0);
  });

  it("uses saved linkedMarketplaceIntegrationId, combines same-account ERLI_SHIPPING + ERLI_EXISTING protocols, and tracks via getBatchParcelTracking", async () => {
    const usedKeys: string[] = [];
    const protocolPdf = await createSamplePdf("COMBINED-PROTOCOL");
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const authHeader = new Headers(init?.headers).get("Authorization");
      if (authHeader) {
        usedKeys.push(authHeader);
      }
      const url = String(input);
      if (url.includes("/shipping/pickupProtocols")) {
        return new Response(
          JSON.stringify({ url: "https://cdn.erli.test/protocol.pdf" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://cdn.erli.test/protocol.pdf") {
        return new Response(protocolPdf, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url.endsWith("/shipping/parcels/_search")) {
        return new Response(
          JSON.stringify([
            {
              id: 201,
              type: "internal",
              orderId: "260101x2",
              dimensions: {
                width: 100,
                height: 100,
                length: 100,
                weight: 1000,
              },
              status: "delivered",
              trackingNumber: "TRK-201",
              shipping: { typeId: "erliPaczkomat" },
              createdAt: "2027-01-01T10:00:00.000Z",
              updatedAt: "2027-01-02T10:00:00.000Z",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shipping/parcels/201") && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({
            id: 201,
            type: "internal",
            dimensions: { width: 100, height: 100, length: 100, weight: 1000 },
            status: "canceled",
            shipping: { typeId: "erliPaczkomat" },
            createdAt: "2027-01-01T10:00:00.000Z",
            updatedAt: "2027-01-01T10:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const registry = new IntegrationRegistry();
    registerErliPlugins(registry, { fetcher });

    const originalMp = {
      id: ERLI_MP_ID,
      accountId: ACCOUNT_ID,
      type: "MARKETPLACE",
      provider: "ERLI",
      status: "ACTIVE",
      encryptedCredentials: VAULT.encrypt({ apiKey: "original-mp-key" }),
      config: {},
    };
    const rowShipping = {
      id: "01900000-0000-7000-8000-000000000051",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: ERLI_SHIP_ID,
      externalShipmentId: "201",
      carrier: "INPOST",
      trackingNumber: "PENDING",
      status: "CREATED",
      cancelledAt: null,
      updatedAt: new Date("2027-01-01T10:00:00.000Z"),
      metadata: {
        source: "ERLI_SHIPPING",
        linkedMarketplaceIntegrationId: ERLI_MP_ID,
        createdShipmentIds: ["201"],
      },
    };
    const rowExisting = {
      id: "01900000-0000-7000-8000-000000000052",
      accountId: ACCOUNT_ID,
      orderId: "01900000-0000-7000-8000-000000000021",
      integrationId: ERLI_MP_ID,
      externalShipmentId: "202",
      carrier: "INPOST",
      trackingNumber: "TRK-202",
      status: "CREATED",
      cancelledAt: null,
      updatedAt: new Date("2027-01-01T10:00:00.000Z"),
      metadata: {
        source: "ERLI_EXISTING",
        linkedMarketplaceIntegrationId: ERLI_MP_ID,
        createdShipmentIds: ["202"],
      },
    };

    const protocolDb = makeDbWithRows([
      [rowShipping, rowExisting],
      [originalMp],
    ]);
    const protocolStream = await downloadProtocolPdfOperation(
      { db: protocolDb, getVault: () => VAULT, registry },
      AUTH,
      [ORDER_ID, "01900000-0000-7000-8000-000000000021"],
    );
    expect(protocolStream.contentLength).toBeGreaterThan(0);

    const cancelDb = makeDbWithRows([
      [{ id: ORDER_ID, status: OrderStatus.PACKED }],
      [rowShipping],
      [originalMp],
    ]);
    await cancelOrderShipment(
      { db: cancelDb, getVault: () => VAULT, registry },
      AUTH,
      ORDER_ID,
    );
    expect(usedKeys).toContain("Bearer original-mp-key");

    const trackingDb = makeDbWithRows([[rowShipping], [originalMp]]);
    const trackingRes = await getShipmentTrackingStatus(
      { db: trackingDb, getVault: () => VAULT, registry },
      AUTH,
      ORDER_ID,
    );
    expect(trackingRes.tracking.isDelivered).toBe(true);
    expect(trackingRes.tracking.trackingNumber).toBe("TRK-201");
  });
});
