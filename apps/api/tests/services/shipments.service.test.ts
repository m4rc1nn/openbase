import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { AuthContext } from "@openbase/authorization";
import { LabelFormat, OrderStatus, PaymentStatus } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import {
  IntegrationRegistry,
  type CourierAdapter,
} from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";
import { createDrizzleShipmentsService } from "../../src/services/shipments.service";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "picker-1",
  actorType: "user",
  role: "warehouse_picker",
  scopes: ["orders:read", "orders:write", "shipments:read", "shipments:create"],
};

const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const COURIER_ID = "550e8400-e29b-41d4-a716-446655440030";
const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

function createMockDispatchDb(options: {
  order: Record<string, unknown>;
  existingActiveShipment?: Record<string, unknown>[];
  inFlightOutbox?: Record<string, unknown>[];
  courier?: Record<string, unknown>[];
}) {
  let selectStep = 0;
  const insertedPayloads: unknown[] = [];

  const tx = {
    select: vi.fn().mockImplementation(() => {
      selectStep += 1;
      if (selectStep === 1) {
        // existingOutbox by dedupKey
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        };
      }
      if (selectStep === 2) {
        // orders row with FOR UPDATE
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([options.order]),
              }),
            }),
          }),
        };
      }
      if (selectStep === 3) {
        // existingActiveShipment
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi
                .fn()
                .mockResolvedValue(options.existingActiveShipment ?? []),
            }),
          }),
        };
      }
      if (selectStep === 4) {
        // inFlightOutbox
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(options.inFlightOutbox ?? []),
            }),
          }),
        };
      }
      // courier integration
      return {
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue(
              options.courier ?? [
                {
                  id: COURIER_ID,
                  type: "COURIER",
                  provider: "INPOST",
                  status: "ACTIVE",
                },
              ],
            ),
          }),
        }),
      };
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockImplementation((val: unknown) => {
        insertedPayloads.push(val);
        return {
          returning: vi
            .fn()
            .mockResolvedValue([
              { id: "550e8400-e29b-41d4-a716-446655440099" },
            ]),
        };
      }),
    }),
  };

  const mockDb = {
    transaction: vi
      .fn()
      .mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
  };

  return { mockDb, insertedPayloads };
}

describe("createDrizzleShipmentsService Stage 1 safety guards", () => {
  it("blocks COD shipment creation with 422 when COD settlement breakdown is missing", async () => {
    const { mockDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "149.90",
        currency: "PLN",
        metadata: {},
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
    );

    await expect(
      service.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-cod-unverified",
      ),
    ).rejects.toThrow(UnprocessableEntityError);
  });

  it("enqueues verified COD amount (subtracting partial payments) into workflow args", async () => {
    const { mockDb, insertedPayloads } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "165.80",
        currency: "PLN",
        metadata: {
          allegroTotalToPayAmount: "165.80",
          allegroTotalToPayCurrency: "PLN",
          allegroPaidAmount: "15.80",
          allegroPaidCurrency: "PLN",
        },
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
    );

    const res = await service.dispatchShipment(
      AUTH,
      {
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        package: { weight: 1.2 },
      },
      "idem-cod-valid",
    );

    expect(res.status).toBe("PENDING");
    expect(insertedPayloads).toHaveLength(1);
    const outboxRow = insertedPayloads[0] as {
      payload: { args: Array<{ codAmount?: number; codCurrency?: string }> };
    };
    expect(outboxRow.payload.args[0]?.codAmount).toBe(150);
    expect(outboxRow.payload.args[0]?.codCurrency).toBe("PLN");
  });

  it("rejects shipment creation with 409 Conflict when marketplace cancellation conflict exists", async () => {
    const { mockDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {
          marketplaceConflict: {
            type: "MARKETPLACE_CANCELLATION_CONFLICT",
            existingStatus: "PACKED",
            incomingStatus: "CANCELLED",
            detectedAt: "2026-12-05T10:00:00.000Z",
          },
        },
      },
    });
    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
    );

    await expect(
      service.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-conflict",
      ),
    ).rejects.toThrow(ConflictError);
  });

  it("rejects duplicate shipment creation with 409 when an active shipment or in-flight outbox request already exists", async () => {
    const { mockDb: activeShipDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {},
      },
      existingActiveShipment: [{ id: "ship-1", trackingNumber: "TRK-1" }],
    });
    const service1 = createDrizzleShipmentsService(
      activeShipDb as unknown as DbClient,
      () => VAULT,
    );

    await expect(
      service1.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-dup-1",
      ),
    ).rejects.toThrow(ConflictError);

    const { mockDb: inFlightDb } = createMockDispatchDb({
      order: {
        id: ORDER_ID,
        status: OrderStatus.PACKED,
        paymentStatus: PaymentStatus.PAID,
        totalGross: "99.00",
        currency: "PLN",
        metadata: {},
      },
      inFlightOutbox: [{ id: "outbox-1" }],
    });
    const service2 = createDrizzleShipmentsService(
      inFlightDb as unknown as DbClient,
      () => VAULT,
    );

    await expect(
      service2.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: COURIER_ID,
          package: { weight: 1.0 },
        },
        "idem-dup-2",
      ),
    ).rejects.toThrow(ConflictError);
  });

  it("allows omitting courierIntegrationId for active ALLEGRO marketplace orders", async () => {
    const allegroIntegrationId = "550e8400-e29b-41d4-a716-446655440077";
    let selectCall = 0;
    const insertedPayloads: unknown[] = [];

    const tx = {
      select: vi.fn().mockImplementation(() => {
        selectCall += 1;
        if (selectCall === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          };
        }
        if (selectCall === 2) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: ORDER_ID,
                      integrationId: allegroIntegrationId,
                      status: OrderStatus.PACKED,
                      paymentStatus: PaymentStatus.PAID,
                      totalGross: "99.00",
                      currency: "PLN",
                      metadata: {},
                    },
                  ]),
                }),
              }),
            }),
          };
        }
        if (selectCall === 3 || selectCall === 4) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([
                {
                  id: allegroIntegrationId,
                  provider: "ALLEGRO",
                  status: "ACTIVE",
                },
              ]),
            }),
          }),
        };
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockImplementation((val: unknown) => {
          insertedPayloads.push(val);
          return {
            returning: vi
              .fn()
              .mockResolvedValue([
                { id: "550e8400-e29b-41d4-a716-446655440099" },
              ]),
          };
        }),
      }),
    };

    const mockDb = {
      transaction: vi
        .fn()
        .mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) =>
          cb(tx),
        ),
    };

    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
    );

    const res = await service.dispatchShipment(
      AUTH,
      {
        orderId: ORDER_ID,
        package: { weight: 1.0 },
      },
      "idem-allegro-no-courier",
    );

    expect(res.courierIntegrationId).toBeNull();
    expect(insertedPayloads).toHaveLength(1);
  });

  it("generates human-readable label filenames and merges multiple 100x150 mm PDFs in batch", async () => {
    const doc1 = await PDFDocument.create();
    doc1.addPage([283.46, 425.2]);
    const pdf1 = Buffer.from(await doc1.save());

    const doc2 = await PDFDocument.create();
    doc2.addPage([283.46, 425.2]);
    const pdf2 = Buffer.from(await doc2.save());

    const encryptedCredentials = VAULT.encrypt({
      organizationId: "123",
      token: "inpost-token",
    });

    const mockAdapter: CourierAdapter = {
      id: "INPOST",
      name: "InPost",
      supportedFormats: [LabelFormat.PDF],
      validateCredentials: vi.fn().mockResolvedValue(true),
      searchPickupPoints: vi.fn().mockResolvedValue([]),
      createShipment: vi.fn(),
      cancelShipment: vi.fn(),
      getTrackingStatus: vi.fn(),
      downloadLabel: vi
        .fn()
        .mockImplementation(async (_creds, shipmentId: string) => ({
          buffer: shipmentId === "ship-ext-1" ? pdf1 : pdf2,
          format: LabelFormat.PDF,
        })),
    };

    const registry = new IntegrationRegistry();
    registry.registerCourier(mockAdapter);

    const orderId2 = "550e8400-e29b-41d4-a716-446655440033";
    const orderIdMissing = "550e8400-e29b-41d4-a716-446655440044";
    const integrationRow = {
      id: COURIER_ID,
      accountId: AUTH.accountId,
      provider: "INPOST",
      encryptedCredentials,
      config: {},
    };

    let selectCount = 0;
    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectCount += 1;
        if (selectCount === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: "550e8400-e29b-41d4-a716-446655440021",
                      accountId: AUTH.accountId,
                      orderId: ORDER_ID,
                      integrationId: COURIER_ID,
                      externalShipmentId: "ship-ext-1",
                      carrier: "INPOST",
                      labelFormat: "PDF",
                      metadata: { source: "DIRECT_COURIER" },
                    },
                  ]),
                }),
              }),
            }),
          };
        }
        if (selectCount === 2) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    externalOrderId: "ALG-2026-101",
                    customerName: "Zofia Łódzka",
                  },
                ]),
              }),
            }),
          };
        }
        if (selectCount === 4) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                orderBy: vi.fn().mockResolvedValue([
                  {
                    id: "550e8400-e29b-41d4-a716-446655440021",
                    accountId: AUTH.accountId,
                    orderId: ORDER_ID,
                    integrationId: COURIER_ID,
                    externalShipmentId: "ship-ext-1",
                    carrier: "INPOST",
                    labelFormat: "PDF",
                    metadata: { source: "DIRECT_COURIER" },
                  },
                  {
                    id: "550e8400-e29b-41d4-a716-446655440022",
                    accountId: AUTH.accountId,
                    orderId: orderId2,
                    integrationId: COURIER_ID,
                    externalShipmentId: "ship-ext-2",
                    carrier: "INPOST",
                    labelFormat: "PDF",
                    metadata: { source: "DIRECT_COURIER" },
                  },
                ]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([integrationRow]),
            }),
          }),
        };
      }),
    };

    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      registry,
    );

    const singleLabel = await service.getShipmentLabel(AUTH, ORDER_ID);
    expect(singleLabel.filename).toBe("etykieta-ALG-2026-101-Zofia-Lodzka.pdf");

    const batch = await service.getBatchShipmentLabelsPdf(AUTH, [
      ORDER_ID,
      orderIdMissing,
      orderId2,
    ]);
    expect(batch.mergedCount).toBe(2);
    expect(batch.skippedCount).toBe(1);
    expect(batch.filename).toBe("etykiety-zbiorcze-100x150.pdf");

    const chunks: Buffer[] = [];
    for await (const chunk of batch.stream) {
      if (Buffer.isBuffer(chunk)) chunks.push(chunk);
    }
    const mergedPdf = await PDFDocument.load(Buffer.concat(chunks));
    expect(mergedPdf.getPageCount()).toBe(2);
  });

  it("reconciles PROCESSED dispatch without shipment against failed Temporal workflow and shipment_commands", async () => {
    const dispatchId = "550e8400-e29b-41d4-a716-446655440090";
    const workflowDedupKey = `shipment-dispatch:${AUTH.accountId}:idem-1`;
    let selectStep = 0;
    const updatedOutboxValues: unknown[] = [];

    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        if (selectStep === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    id: dispatchId,
                    aggregateId: ORDER_ID,
                    status: "PROCESSED",
                    retryCount: 0,
                    lastError: null,
                    deduplicationKey: workflowDedupKey,
                    processedAt: new Date("2026-12-09T17:24:25.000Z"),
                    createdAt: new Date("2026-12-09T17:24:24.000Z"),
                  },
                ]),
              }),
            }),
          };
        }
        if (selectStep === 2) {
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
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    errorMessage:
                      "Allegro getCreateShipmentCommandStatus failed (404 Not Found): Podany punkt nie został odnaleziony",
                  },
                ]),
              }),
            }),
          }),
        };
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockImplementation((vals: unknown) => {
          updatedOutboxValues.push(vals);
          return {
            where: vi.fn().mockResolvedValue([]),
          };
        }),
      }),
    };

    const temporalInspector = {
      describeWorkflow: vi.fn().mockResolvedValue({
        kind: "FAILED",
        errorCode: "WORKFLOW_FAILED",
        errorMessage: "Order synchronization workflow failed.",
      }),
      close: vi.fn(),
    };

    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      undefined,
      { temporalInspector },
    );

    const status = await service.getDispatchStatus(AUTH, dispatchId);
    expect(temporalInspector.describeWorkflow).toHaveBeenCalledWith(
      workflowDedupKey,
      "Shipment dispatch workflow",
    );
    expect(status.status).toBe("FAILED");
    expect(status.lastError).toContain("Podany punkt nie został odnaleziony");
    expect(status.shipment).toBeNull();
    expect(updatedOutboxValues).toHaveLength(1);
    expect(updatedOutboxValues[0]).toEqual(
      expect.objectContaining({
        status: "FAILED",
        lastError: expect.stringContaining(
          "Podany punkt nie został odnaleziony",
        ),
      }),
    );
  });

  it("keeps PROCESSED status when Temporal workflow is still RUNNING", async () => {
    const dispatchId = "550e8400-e29b-41d4-a716-446655440091";
    const workflowDedupKey = `shipment-dispatch:${AUTH.accountId}:idem-2`;
    let selectStep = 0;

    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        if (selectStep === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    id: dispatchId,
                    aggregateId: ORDER_ID,
                    status: "PROCESSED",
                    retryCount: 0,
                    lastError: null,
                    deduplicationKey: workflowDedupKey,
                    processedAt: new Date("2026-12-09T17:24:25.000Z"),
                    createdAt: new Date("2026-12-09T17:24:24.000Z"),
                  },
                ]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          }),
        };
      }),
    };

    const temporalInspector = {
      describeWorkflow: vi.fn().mockResolvedValue({ kind: "RUNNING" }),
      close: vi.fn(),
    };

    const service = createDrizzleShipmentsService(
      mockDb as unknown as DbClient,
      () => VAULT,
      undefined,
      { temporalInspector },
    );

    const status = await service.getDispatchStatus(AUTH, dispatchId);
    expect(status.status).toBe("PROCESSED");
    expect(status.lastError).toBeNull();
    expect(status.shipment).toBeNull();
  });

  it("synchronously rejects dispatchShipment before outbox insert when WzA belongs to another Allegro account or non-Allegro channel", async () => {
    const ALLEGRO_A_ID = "550e8400-e29b-41d4-a716-446655440011";
    const ALLEGRO_B_ID = "550e8400-e29b-41d4-a716-446655440012";
    const WZA_B_ID = "550e8400-e29b-41d4-a716-446655440032";

    const buildMismatchDb = (orderInt: Record<string, unknown>) => {
      let step = 0;
      const insertFn = vi.fn();
      const tx = {
        select: vi.fn().mockImplementation(() => {
          step += 1;
          if (step === 1) {
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            };
          }
          if (step === 2) {
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  for: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue([
                      {
                        id: ORDER_ID,
                        integrationId: String(orderInt.id),
                        status: OrderStatus.PACKED,
                        paymentStatus: PaymentStatus.PAID,
                        totalGross: "100.00",
                        currency: "PLN",
                        metadata: {},
                      },
                    ]),
                  }),
                }),
              }),
            };
          }
          if (step === 3 || step === 4) {
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([]),
                }),
              }),
            };
          }
          if (step === 5) {
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      id: WZA_B_ID,
                      type: "COURIER",
                      provider: "ALLEGRO_WZA",
                      status: "ACTIVE",
                      parentIntegrationId: ALLEGRO_B_ID,
                      config: { linkedMarketplaceIntegrationId: ALLEGRO_B_ID },
                    },
                  ]),
                }),
              }),
            };
          }
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([orderInt]),
              }),
            }),
          };
        }),
        insert: insertFn,
      };
      return {
        db: {
          transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) =>
            cb(tx),
          ),
        } as unknown as DbClient,
        insertFn,
      };
    };

    const crossAccount = buildMismatchDb({
      id: ALLEGRO_A_ID,
      type: "MARKETPLACE",
      provider: "ALLEGRO",
      status: "ACTIVE",
    });
    const svc1 = createDrizzleShipmentsService(crossAccount.db, () => VAULT);

    await expect(
      svc1.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: WZA_B_ID,
          package: { weight: 1.0 },
        },
        "idem-wza-mismatch",
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(crossAccount.insertFn).not.toHaveBeenCalled();

    const nonAllegro = buildMismatchDb({
      id: "550e8400-e29b-41d4-a716-446655440019",
      type: "MARKETPLACE",
      provider: "SHOPIFY",
      status: "ACTIVE",
    });
    const svc2 = createDrizzleShipmentsService(nonAllegro.db, () => VAULT);

    await expect(
      svc2.dispatchShipment(
        AUTH,
        {
          orderId: ORDER_ID,
          courierIntegrationId: WZA_B_ID,
          package: { weight: 1.0 },
        },
        "idem-wza-shopify",
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(nonAllegro.insertFn).not.toHaveBeenCalled();
  });

  it("streams live Allegro WzA PDF label by resolving an IN_PROGRESS shipment command", async () => {
    const commandId = "2013ee05-25b0-4e13-a992-5e48e22f1179";
    const resolvedWzaUuid = "550e8400-e29b-41d4-a716-446655440088";
    const integrationId = "550e8400-e29b-41d4-a716-446655440055";
    const doc = await PDFDocument.create();
    doc.addPage([283.46, 425.2]);
    const pdfBuffer = Buffer.from(await doc.save());

    const encryptedCredentials = VAULT.encrypt({
      accessToken: "allegro-oauth-token",
      baseUrl: "https://api.allegro.mock",
    });

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (
        u.endsWith(
          `/shipment-management/shipments/create-commands/${commandId}`,
        )
      ) {
        return new Response(
          JSON.stringify({
            commandId,
            status: "SUCCESS",
            shipmentId: resolvedWzaUuid,
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { shipmentIds: string[] };
        expect(body.shipmentIds).toEqual([resolvedWzaUuid]);
        return new Response(pdfBuffer, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const updatePayloads: Array<Record<string, unknown>> = [];
    let selectIdx = 0;
    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectIdx += 1;
        if (selectIdx === 1) {
          return {
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: async () => [
                    {
                      id: "550e8400-e29b-41d4-a716-446655440021",
                      accountId: AUTH.accountId,
                      orderId: ORDER_ID,
                      integrationId,
                      externalShipmentId:
                        "QUxMRUdSTzpBRDA0V1ZOSkRDTTM0M0NGUg==",
                      carrier: "ALLEGRO",
                      trackingNumber: "AD04WVNJDCM343CFR",
                      status: "CREATED",
                      labelFormat: null,
                      metadata: { source: "ALLEGRO_EXISTING" },
                      cancelledAt: null,
                    },
                  ],
                }),
              }),
            }),
          };
        }
        if (selectIdx === 2) {
          return {
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    externalOrderId: "ALG-LIVE-1",
                    customerName: "Jan Kowalski",
                  },
                ],
              }),
            }),
          };
        }
        if (selectIdx === 3) {
          return {
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    id: "550e8400-e29b-41d4-a716-446655440077",
                    commandId,
                    status: "IN_PROGRESS",
                    externalShipmentId: null,
                  },
                ],
              }),
            }),
          };
        }
        return {
          from: () => ({
            where: () => ({
              limit: async () => [
                {
                  id: integrationId,
                  accountId: AUTH.accountId,
                  type: "MARKETPLACE",
                  provider: "ALLEGRO",
                  status: "ACTIVE",
                  encryptedCredentials,
                  config: {},
                },
              ],
            }),
          }),
        };
      }),
      update: vi.fn().mockReturnValue({
        set: (vals: Record<string, unknown>) => {
          updatePayloads.push(vals);
          return { where: async () => [] };
        },
      }),
    } as unknown as DbClient;

    const service = createDrizzleShipmentsService(
      mockDb,
      () => VAULT,
      registry,
    );

    const res = await service.getShipmentLabel(AUTH, ORDER_ID);
    expect(res.contentType).toBe("application/pdf");
    expect(res.filename).toBe("etykieta-ALG-LIVE-1-Jan-Kowalski.pdf");
    expect(
      updatePayloads.some(
        (p) =>
          p.status === "SUCCESS" && p.externalShipmentId === resolvedWzaUuid,
      ),
    ).toBe(true);
  });

  it("streams live direct courier label via adapter.downloadLabel", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([283.46, 425.2]);
    const pdfBuffer = Buffer.from(await doc.save());

    const encryptedCredentials = VAULT.encrypt({
      organizationId: "123",
      token: "inpost-token",
    });

    const mockAdapter: CourierAdapter = {
      id: "INPOST",
      name: "InPost",
      supportedFormats: [LabelFormat.PDF],
      validateCredentials: vi.fn().mockResolvedValue(true),
      searchPickupPoints: vi.fn().mockResolvedValue([]),
      createShipment: vi.fn(),
      cancelShipment: vi.fn(),
      getTrackingStatus: vi.fn(),
      downloadLabel: vi.fn().mockResolvedValue({
        buffer: pdfBuffer,
        format: LabelFormat.PDF,
      }),
    };

    const registry = new IntegrationRegistry();
    registry.registerCourier(mockAdapter);

    let selectIdx = 0;
    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        selectIdx += 1;
        if (selectIdx === 1) {
          return {
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: async () => [
                    {
                      id: "550e8400-e29b-41d4-a716-446655440022",
                      accountId: AUTH.accountId,
                      orderId: ORDER_ID,
                      integrationId: COURIER_ID,
                      externalShipmentId: "inpost-ship-1",
                      carrier: "INPOST",
                      trackingNumber: "6200001234",
                      status: "CREATED",
                      labelFormat: "PDF",
                      metadata: { source: "DIRECT_COURIER" },
                      cancelledAt: null,
                    },
                  ],
                }),
              }),
            }),
          };
        }
        if (selectIdx === 2) {
          return {
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    externalOrderId: "ORD-INPOST-1",
                    customerName: "Anna Nowak",
                  },
                ],
              }),
            }),
          };
        }
        return {
          from: () => ({
            where: () => ({
              limit: async () => [
                {
                  id: COURIER_ID,
                  accountId: AUTH.accountId,
                  provider: "INPOST",
                  encryptedCredentials,
                  config: {},
                },
              ],
            }),
          }),
        };
      }),
    } as unknown as DbClient;

    const service = createDrizzleShipmentsService(
      mockDb,
      () => VAULT,
      registry,
    );

    const res = await service.getShipmentLabel(AUTH, ORDER_ID);
    expect(res.contentType).toBe("application/pdf");
    expect(res.filename).toBe("etykieta-ORD-INPOST-1-Anna-Nowak.pdf");
    expect(mockAdapter.downloadLabel).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "123" }),
      "inpost-ship-1",
      LabelFormat.PDF,
    );
  });

  it("cancelShipment invokes adapter.cancelShipment for INPOST and rejects when no courier adapter is registered", async () => {
    const integrationId = "550e8400-e29b-41d4-a716-446655440066";
    const shipmentId = "550e8400-e29b-41d4-a716-446655440067";
    const encryptedCredentials = VAULT.encrypt({
      organizationId: "123",
      token: "inpost-token",
    });

    const makeCancelDb = () => {
      const txCalled = vi.fn();
      let selectIdx = 0;
      const db = {
        select: vi.fn().mockImplementation(() => {
          selectIdx += 1;
          if (selectIdx === 1) {
            return {
              from: () => ({
                where: () => ({
                  limit: async () => [{ id: ORDER_ID, status: "PACKED" }],
                }),
              }),
            };
          }
          if (selectIdx === 2) {
            return {
              from: () => ({
                where: () => ({
                  orderBy: () => ({
                    limit: async () => [
                      {
                        id: shipmentId,
                        accountId: AUTH.accountId,
                        orderId: ORDER_ID,
                        integrationId,
                        externalShipmentId: "inpost-ext-1",
                        carrier: "INPOST",
                        trackingNumber: "TRK-INPOST-1",
                        status: "CREATED",
                        labelFormat: "PDF",
                        metadata: { source: "DIRECT_COURIER" },
                        cancelledAt: null,
                      },
                    ],
                  }),
                }),
              }),
            };
          }
          return {
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    id: integrationId,
                    accountId: AUTH.accountId,
                    type: "COURIER",
                    provider: "INPOST",
                    encryptedCredentials,
                    config: {},
                  },
                ],
              }),
            }),
          };
        }),
        transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
          txCalled();
          return cb({
            update: vi.fn().mockReturnValue({
              set: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValue([]),
              }),
            }),
            insert: vi.fn().mockReturnValue({
              values: vi.fn().mockResolvedValue([]),
            }),
          });
        }),
      } as unknown as DbClient;
      return { db, txCalled };
    };

    const emptyRegistry = new IntegrationRegistry();
    const missingCtx = makeCancelDb();
    const missingService = createDrizzleShipmentsService(
      missingCtx.db,
      () => VAULT,
      emptyRegistry,
    );
    await expect(
      missingService.cancelShipment(AUTH, ORDER_ID),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(missingCtx.txCalled).not.toHaveBeenCalled();

    const cancelShipment = vi.fn().mockResolvedValue(undefined);
    const inpostRegistry = new IntegrationRegistry();
    inpostRegistry.registerCourier({
      id: "INPOST",
      name: "InPost",
      supportedFormats: [LabelFormat.PDF],
      validateCredentials: vi.fn().mockResolvedValue(true),
      searchPickupPoints: vi.fn().mockResolvedValue([]),
      createShipment: vi.fn(),
      cancelShipment,
      getTrackingStatus: vi.fn(),
    });
    const okCtx = makeCancelDb();
    const okService = createDrizzleShipmentsService(
      okCtx.db,
      () => VAULT,
      inpostRegistry,
    );
    const res = await okService.cancelShipment(AUTH, ORDER_ID);
    expect(res.status).toBe("CANCELLED");
    expect(cancelShipment).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "123" }),
      "inpost-ext-1",
    );
    expect(okCtx.txCalled).toHaveBeenCalledTimes(1);
  });
});
