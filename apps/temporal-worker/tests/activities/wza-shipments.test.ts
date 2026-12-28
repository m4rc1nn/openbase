import { describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { ApplicationFailure } from "@temporalio/activity";
import type { DbClient } from "@openbase/database";
import {
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
} from "@openbase/integration-allegro";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import {
  cancelCourierShipment,
  createCourierShipment,
  persistShipmentDetails,
} from "../../src/activities/shipments";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000001";
const ORDER_ID = "01900000-0000-7000-8000-000000000010";
const MARKETPLACE_ID = "01900000-0000-7000-8000-000000000020";
const WZA_ID = "01900000-0000-7000-8000-000000000030";

const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

const ENCRYPTED_ALLEGRO = VAULT.encrypt({
  accessToken: "allegro-token",
  baseUrl: "https://api.allegro.mock",
});

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    accountId: ACCOUNT_ID,
    integrationId: MARKETPLACE_ID,
    externalOrderId: "cf-order-1",
    status: "PACKED",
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
    totalGross: "999.00",
    currency: "PLN",
    metadata: {},
    ...overrides,
  };
}

function makeMarketplaceIntegration() {
  return {
    id: MARKETPLACE_ID,
    accountId: ACCOUNT_ID,
    type: "MARKETPLACE",
    provider: "ALLEGRO",
    status: "ACTIVE",
    encryptedCredentials: ENCRYPTED_ALLEGRO,
    config: {},
  };
}

function makeWzaIntegration(configOverrides: Record<string, unknown> = {}) {
  return {
    id: WZA_ID,
    accountId: ACCOUNT_ID,
    type: "COURIER",
    provider: "ALLEGRO_WZA",
    status: "ACTIVE",
    encryptedCredentials: VAULT.encrypt({
      mode: "LINKED_MARKETPLACE",
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
    }),
    config: {
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      codIban: "PL61109010140000071219812874",
      codOwnerName: "Sklep Sp. z o.o.",
      defaultAdditionalServices: ["sendingAtPoint", "invalidService"],
      defaultAdditionalProperties: {
        "inpost#sendingMethod": "parcel_locker",
        "invalid#prop": "bad",
      },
      ...configOverrides,
    },
  };
}

interface CommandRecord {
  id: string;
  accountId: string;
  orderId: string;
  integrationId: string;
  dispatchIdempotencyKey: string;
  packageIndex: number;
  commandId: string;
  status: string;
  externalShipmentId: string | null;
  carrierId: string | null;
  trackingNumbers: string[];
  errorMessage: string | null;
}

describe("Temporal WzA Multi-Package, Idempotency & Compensation", () => {
  it("sends single DPD multi-package command, uses suggestedInput COD (not totalGross), and filters services/properties", async () => {
    const createBodies: Array<Record<string, unknown>> = [];
    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              credentialsId: null,
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
                email: "magazyn@example.test",
                phone: "+48600111222",
              },
              cashOnDelivery: { amount: "120.00", currency: "PLN" },
              insurance: { amount: "120.00", currency: "PLN" },
              additionalServices: [],
              additionalProperties: {},
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
                additionalServices: [
                  { id: "sendingAtPoint", name: "Punkt", description: null },
                ],
                additionalProperties: [
                  {
                    id: "inpost#sendingMethod",
                    options: ["parcel_locker", "pop"],
                  },
                ],
                cashOnDelivery: {
                  limit: { amount: "5000.00", currency: "PLN" },
                  forceRequireIban: true,
                },
                insurance: { limit: { amount: "50000.00", currency: "PLN" } },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/create-commands")) {
        const parsed = JSON.parse(String(init?.body)) as Record<
          string,
          unknown
        >;
        createBodies.push(parsed);
        return new Response(
          JSON.stringify({
            commandId: parsed["commandId"],
            status: "SUCCESS",
            shipmentId: "wza-dpd-1",
          }),
          { status: 201 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-dpd-1")) {
        return new Response(
          JSON.stringify({
            id: "wza-dpd-1",
            carrier: "DPD",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-001" },
                ],
              },
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-002" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4\n%dpd\n"), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const commandRows: CommandRecord[] = [];
    const insertedShipments: Array<Record<string, unknown>> = [];

    let step = 0;
    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockImplementation(() => {
            step += 1;
            const rows =
              step === 1
                ? [makeOrder()]
                : step === 2
                  ? [] // existingByIdempotency
                  : step === 3
                    ? [] // existingActiveForOrder
                    : step === 4
                      ? [makeMarketplaceIntegration()] // orderIntegration
                      : step === 5
                        ? [makeWzaIntegration()] // explicitCourierIntegration
                        : step === 6
                          ? [makeMarketplaceIntegration()] // linkedMarketplace
                          : []; // shipmentCommands lookup
            return {
              limit: vi.fn().mockResolvedValue(rows),
              then: (resolve: (val: unknown) => void) =>
                Promise.resolve(rows).then(resolve),
            };
          }),
        })),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => ({
          where: vi.fn().mockImplementation(async () => {
            if (commandRows[0]) {
              Object.assign(commandRows[0], vals);
            }
            return [];
          }),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("commandId" in vals) {
            const rec: CommandRecord = {
              id: "cmd-row-1",
              accountId: String(vals["accountId"]),
              orderId: String(vals["orderId"]),
              integrationId: String(vals["integrationId"]),
              dispatchIdempotencyKey: String(vals["dispatchIdempotencyKey"]),
              packageIndex: Number(vals["packageIndex"]),
              commandId: String(vals["commandId"]),
              status: String(vals["status"] ?? "PENDING"),
              externalShipmentId: null,
              carrierId: null,
              trackingNumbers: [],
              errorMessage: null,
            };
            commandRows.push(rec);
            return {
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([rec]),
              }),
            };
          }
          insertedShipments.push(vals);
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-rec-1" }]),
          };
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      {
        db,
        vault: VAULT,
        registry,
      },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        courierIntegrationId: WZA_ID,
        dimensions: { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
        packages: [
          {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1.5,
            textOnLabel: "P1",
          },
          {
            lengthMm: 400,
            widthMm: 200,
            heightMm: 100,
            weightKg: 2.5,
            textOnLabel: "P2",
          },
        ],
      },
    );

    expect(createBodies).toHaveLength(1);
    const inputSent = createBodies[0]?.["input"] as Record<string, unknown>;
    expect(Array.isArray(inputSent["packages"])).toBe(true);
    expect((inputSent["packages"] as unknown[]).length).toBe(2);
    // COD is 120.00 from suggestedInput, NOT 999.00 from order.totalGross
    expect(inputSent["cashOnDelivery"]).toEqual({
      amount: "120.00",
      currency: "PLN",
      iban: "PL61109010140000071219812874",
      ownerName: "Sklep Sp. z o.o.",
    });
    expect(inputSent["additionalServices"]).toEqual(["sendingAtPoint"]);
    expect(inputSent["additionalProperties"]).toEqual({
      "inpost#sendingMethod": "parcel_locker",
    });

    expect(result.source).toBe("ALLEGRO_WZA");
    expect(result.createdByOperation).toBe(true);
    expect(result.createdShipmentIds).toEqual(["wza-dpd-1"]);
    expect(result.trackingNumber).toBe("DPD-001");
    expect(commandRows[0]?.status).toBe("SUCCESS");
    expect(commandRows[0]?.trackingNumbers).toEqual(["DPD-001", "DPD-002"]);
  });

  it("resumes partial multi-package non-DPD dispatch without duplicating already-succeeded command", async () => {
    const createdCalls: string[] = [];
    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "inpost-method",
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "inpost-method",
                name: "Allegro Paczkomat InPost",
                carrierId: "INPOST",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/create-commands")) {
        const parsed = JSON.parse(String(init?.body)) as Record<
          string,
          unknown
        >;
        createdCalls.push(String(parsed["commandId"]));
        return new Response(
          JSON.stringify({
            commandId: parsed["commandId"],
            status: "SUCCESS",
            shipmentId: "wza-inpost-pkg2",
          }),
          { status: 201 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-inpost-pkg2")) {
        return new Response(
          JSON.stringify({
            id: "wza-inpost-pkg2",
            carrier: "INPOST",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "INPOST", carrierWaybill: "INP-002" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        const body = JSON.parse(String(init?.body)) as {
          shipmentIds: string[];
        };
        expect(body.shipmentIds).toEqual([
          "wza-inpost-pkg1",
          "wza-inpost-pkg2",
        ]);
        return new Response(Buffer.from("%PDF-1.4\n%inpost\n"), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const preExistingCmd0: CommandRecord = {
      id: "cmd-0",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: WZA_ID,
      dispatchIdempotencyKey: "shipment:order-1:0",
      packageIndex: 0,
      commandId: "existing-cmd-0",
      status: "SUCCESS",
      externalShipmentId: "wza-inpost-pkg1",
      carrierId: "INPOST",
      trackingNumbers: ["INP-001"],
      errorMessage: null,
    };

    let step = 0;
    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockImplementation(() => {
            step += 1;
            const rows =
              step === 1
                ? [makeOrder()]
                : step === 2
                  ? []
                  : step === 3
                    ? []
                    : step === 4
                      ? [makeMarketplaceIntegration()]
                      : step === 5
                        ? [makeWzaIntegration()]
                        : step === 6
                          ? [makeMarketplaceIntegration()]
                          : step === 7
                            ? [preExistingCmd0] // pkg 0 already succeeded!
                            : []; // pkg 1 not yet created
            return {
              limit: vi.fn().mockResolvedValue(rows),
              then: (resolve: (val: unknown) => void) =>
                Promise.resolve(rows).then(resolve),
            };
          }),
        })),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockResolvedValue([]),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("commandId" in vals) {
            return {
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([
                  {
                    ...preExistingCmd0,
                    id: "cmd-1",
                    packageIndex: 1,
                    commandId: vals["commandId"],
                    status: "PENDING",
                    externalShipmentId: null,
                    trackingNumbers: [],
                  },
                ]),
              }),
            };
          }
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-rec-2" }]),
          };
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      {
        db,
        vault: VAULT,
        registry,
      },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        courierIntegrationId: WZA_ID,
        dimensions: { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
        packages: [
          { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
          { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 2 },
        ],
      },
    );

    // Only 1 create-command sent (for package 1); package 0 was reused!
    expect(createdCalls).toHaveLength(1);
    expect(result.createdShipmentIds).toEqual([
      "wza-inpost-pkg1",
      "wza-inpost-pkg2",
    ]);
  });

  it("never cancels Priority 1 ALLEGRO_EXISTING shipments during saga compensation", async () => {
    const cancelSpy = vi.fn();
    const registry = new IntegrationRegistry();
    registry.registerCourier({
      id: "ALLEGRO_WZA",
      name: "WzA",
      supportedFormats: [],
      validateCredentials: vi.fn(),
      searchPickupPoints: vi.fn(),
      createShipment: vi.fn(),
      cancelShipment: cancelSpy,
      getTrackingStatus: vi.fn(),
    });

    await cancelCourierShipment(
      {
        db: {} as DbClient,
        vault: VAULT,
        registry,
      },
      {
        orderId: ORDER_ID,
        shipmentId: "existing-wza-uuid",
        source: "ALLEGRO_EXISTING",
        createdByOperation: false,
      },
    );

    expect(cancelSpy).not.toHaveBeenCalled();
  });

  it("keeps order status in PACKED (never DISPATCHED) after persistShipmentDetails", async () => {
    const updatedStatuses: string[] = [];
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([makeOrder({ status: "PAID" })]),
        }),
      }),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          update: vi.fn().mockReturnValue({
            set: vi.fn().mockImplementation((vals: { status: string }) => {
              updatedStatuses.push(vals.status);
              return { where: vi.fn().mockResolvedValue([]) };
            }),
          }),
          insert: vi.fn().mockReturnValue({
            values: vi.fn().mockResolvedValue([]),
          }),
        }),
      ),
    } as unknown as DbClient;

    await persistShipmentDetails(
      {
        db,
        vault: VAULT,
        registry: new IntegrationRegistry(),
      },
      {
        orderId: ORDER_ID,
        shipment: {
          shipmentRecordId: "rec-1",
          shipmentId: "wza-1",
          trackingNumber: "DPD-001",
          trackingUrl: "",
          carrier: "DPD",
          labelFormat: "PDF" as never,
          source: "ALLEGRO_WZA",
          createdByOperation: true,
          createdShipmentIds: ["wza-1"],
        },
      },
    );

    expect(updatedStatuses).toEqual(["PACKED"]);
    expect(updatedStatuses).not.toContain("DISPATCHED");
  });

  it("throws non-retryable InvalidCodAmountError when forceRequireIban is true and codIban is missing", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              cashOnDelivery: { amount: "50.00", currency: "PLN" },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                carrierId: "DPD",
                cashOnDelivery: {
                  limit: { amount: "5000.00", currency: "PLN" },
                  forceRequireIban: true,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    let step = 0;
    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockImplementation(() => {
            step += 1;
            const rows =
              step === 1
                ? [makeOrder()]
                : step === 2
                  ? []
                  : step === 3
                    ? []
                    : step === 4
                      ? [makeMarketplaceIntegration()]
                      : step === 5
                        ? [makeWzaIntegration({ codIban: undefined })]
                        : [makeMarketplaceIntegration()];
            return {
              limit: vi.fn().mockResolvedValue(rows),
              then: (resolve: (val: unknown) => void) =>
                Promise.resolve(rows).then(resolve),
            };
          }),
        })),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    await expect(
      createCourierShipment(
        {
          db,
          vault: VAULT,
          registry,
        },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-1:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toBeInstanceOf(ApplicationFailure);
  });

  it("skips ALLEGRO_EXISTING non-UUID shipment when shipment_commands already has a SUCCESS WzA UUID and downloads the PDF label", async () => {
    const existingWzaUuid = "da9ed912-121c-4c93-b1ec-37800c721c84";
    const downloadedLabelIds: string[][] = [];
    let createCommandCalled = false;

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(
          JSON.stringify({
            shipments: [
              {
                id: "QUxMRUdSTzpBRDBTUjJLNEpLTjZERk1YMg==",
                waybill: "AD0SR2K4JKN6DFMX2",
                carrierId: "ALLEGRO",
                carrierName: "ALLEGRO",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "orlen-method",
              credentialsId: null,
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
                email: "magazyn@example.test",
                phone: "+48600111222",
              },
              additionalServices: [],
              additionalProperties: {},
            },
            deliveryOptions: [
              {
                deliveryMethodId: "orlen-method",
                name: "Allegro One Box, ORLEN Paczka",
                carrierId: "ORLEN",
                additionalServices: [],
                additionalProperties: [],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/create-commands")) {
        createCommandCalled = true;
        return new Response("Should not recreate", { status: 500 });
      }
      if (u.endsWith("/shipment-management/label")) {
        const parsed = JSON.parse(String(init?.body)) as {
          shipmentIds: string[];
        };
        downloadedLabelIds.push(parsed.shipmentIds);
        return new Response(Buffer.from("%PDF-1.4\n%wza-retry\n"), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const existingCommandRow: CommandRecord = {
      id: "cmd-row-1",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: WZA_ID,
      dispatchIdempotencyKey: "shipment:order-1:0",
      packageIndex: 0,
      commandId: "c372dd9e-3703-485a-afec-23dd771fe23a",
      status: "SUCCESS",
      externalShipmentId: existingWzaUuid,
      carrierId: "ORLEN",
      trackingNumbers: ["3401013010715"],
      errorMessage: null,
    };

    const insertedShipments: Array<Record<string, unknown>> = [];
    let step = 0;
    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockImplementation(() => {
            step += 1;
            const rows =
              step === 1
                ? [makeOrder()]
                : step === 2
                  ? [] // existingByIdempotency
                  : step === 3
                    ? [] // existingActiveForOrder
                    : step === 4
                      ? [makeMarketplaceIntegration()] // orderIntegration
                      : step === 5
                        ? [{ externalShipmentId: existingWzaUuid }] // Priority 1 shipment_commands check
                        : step === 6
                          ? [makeWzaIntegration()] // wzaIntegration
                          : step === 7
                            ? [makeMarketplaceIntegration()] // linkedMarketplace
                            : [existingCommandRow]; // Priority 2 shipment_commands lookup
            return {
              limit: vi.fn().mockResolvedValue(rows),
              then: (resolve: (val: unknown) => void) =>
                Promise.resolve(rows).then(resolve),
            };
          }),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          insertedShipments.push(vals);
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-wza-resumed" }]),
          };
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        courierIntegrationId: WZA_ID,
        dimensions: {
          lengthMm: 300,
          widthMm: 200,
          heightMm: 100,
          weightKg: 1,
        },
      },
    );

    expect(createCommandCalled).toBe(false);
    expect(downloadedLabelIds).toEqual([]);
    expect(result.source).toBe("ALLEGRO_WZA");
    expect(result.shipmentId).toBe(existingWzaUuid);
    expect(result.trackingNumber).toBe("3401013010715");
    expect(result.carrier).toBe("ORLEN");
    expect(result.labelFormat).toBe("PDF");
    expect(insertedShipments).toHaveLength(1);
  });

  it("ignores cancelled existingByIdempotency row, derives a workflow-scoped idempotency key, and creates a new WzA shipment", async () => {
    const createdCommandBodies: Array<Record<string, unknown>> = [];

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "orlen-method",
              credentialsId: null,
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
                email: "magazyn@example.test",
                phone: "+48600111222",
              },
              additionalServices: [],
              additionalProperties: {},
            },
            deliveryOptions: [
              {
                deliveryMethodId: "orlen-method",
                name: "Allegro One Box, ORLEN Paczka",
                carrierId: "ORLEN",
                additionalServices: [],
                additionalProperties: [],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/create-commands")) {
        const parsed = JSON.parse(String(init?.body)) as Record<
          string,
          unknown
        >;
        createdCommandBodies.push(parsed);
        return new Response(
          JSON.stringify({
            commandId: parsed["commandId"],
            status: "SUCCESS",
            shipmentId: "wza-recreated-uuid",
          }),
          { status: 201 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-recreated-uuid")) {
        return new Response(
          JSON.stringify({
            id: "wza-recreated-uuid",
            carrier: "ORLEN",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "ORLEN", carrierWaybill: "3401013010999" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4\n%recreated\n"), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const commandRows: CommandRecord[] = [];
    const insertedShipments: Array<Record<string, unknown>> = [];
    let step = 0;

    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation(() => ({
          where: vi.fn().mockImplementation(() => {
            step += 1;
            const rows =
              step === 1
                ? [makeOrder()]
                : step === 2
                  ? [
                      {
                        id: "ship-cancelled-old",
                        accountId: ACCOUNT_ID,
                        orderId: ORDER_ID,
                        integrationId: MARKETPLACE_ID,
                        idempotencyKey: "shipment:order-1:0",
                        carrier: "ALLEGRO",
                        externalShipmentId: "OLD-SHIP",
                        trackingNumber: "OLD-TRACK",
                        trackingUrl: null,
                        status: "CANCELLED",
                        labelFormat: null,
                        metadata: { source: "ALLEGRO_EXISTING" },
                        cancelledAt: new Date("2026-12-09T18:01:44.000Z"),
                      },
                    ] // existingByIdempotency (cancelled!)
                  : step === 3
                    ? [] // retryByEffectiveKey
                    : step === 4
                      ? [] // existingActiveForOrder
                      : step === 5
                        ? [makeMarketplaceIntegration()] // orderIntegration
                        : step === 6
                          ? [makeWzaIntegration()] // wzaIntegration
                          : step === 7
                            ? [makeMarketplaceIntegration()] // linkedMarketplace
                            : []; // shipment_commands lookup
            return {
              limit: vi.fn().mockResolvedValue(rows),
              then: (resolve: (val: unknown) => void) =>
                Promise.resolve(rows).then(resolve),
            };
          }),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("commandId" in vals) {
            const cmd: CommandRecord = {
              id: "cmd-new-1",
              accountId: String(vals["accountId"]),
              orderId: String(vals["orderId"]),
              integrationId: String(vals["integrationId"]),
              dispatchIdempotencyKey: String(vals["dispatchIdempotencyKey"]),
              packageIndex: Number(vals["packageIndex"]),
              commandId: String(vals["commandId"]),
              status: String(vals["status"]),
              externalShipmentId: null,
              carrierId: null,
              trackingNumbers: [],
              errorMessage: null,
            };
            commandRows.push(cmd);
            return {
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([cmd]),
              }),
            };
          }
          insertedShipments.push(vals);
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-new-active" }]),
          };
        }),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        dispatchWorkflowId: "shipment-dispatch:acc-1:new-wf-123",
        courierIntegrationId: WZA_ID,
        dimensions: {
          lengthMm: 300,
          widthMm: 200,
          heightMm: 100,
          weightKg: 1,
        },
      },
    );

    expect(createdCommandBodies).toHaveLength(1);
    expect(commandRows[0]?.dispatchIdempotencyKey).toBe(
      "shipment:order-1:0:shipment-dispatch:acc-1:new-wf-123",
    );
    expect(insertedShipments[0]?.idempotencyKey).toBe(
      "shipment:order-1:0:shipment-dispatch:acc-1:new-wf-123",
    );
    expect(result.shipmentId).toBe("wza-recreated-uuid");
    expect(result.trackingNumber).toBe("3401013010999");
    expect(result.labelFormat).toBe("PDF");
  });

  it("rejects createCourierShipment with non-retryable CourierAccountMismatchError when WzA belongs to another Allegro account", async () => {
    const OTHER_MARKETPLACE_ID = "01900000-0000-7000-8000-000000000021";
    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [makeOrder()]
            : selectStep === 2 || selectStep === 3
              ? []
              : selectStep === 4
                ? [makeMarketplaceIntegration()]
                : [
                    {
                      ...makeWzaIntegration({
                        linkedMarketplaceIntegrationId: OTHER_MARKETPLACE_ID,
                      }),
                      parentIntegrationId: OTHER_MARKETPLACE_ID,
                    },
                  ];
        if (selectStep === 4) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue(rows),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(rows),
          }),
        };
      }),
    } as unknown as DbClient;

    const mockFetcher: typeof fetch = async (url) => {
      if (url.toString().includes("/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );

    await expect(
      createCourierShipment(
        { db, vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-1:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toMatchObject({
      type: "CourierAccountMismatchError",
      nonRetryable: true,
    });
  });

  it("never falls back to another account's WzA or InPost when courierIntegrationId is omitted, returns matching-parent WzA, and rejects inactive WzA with CourierIneligibleError", async () => {
    const OTHER_MARKETPLACE_ID = "01900000-0000-7000-8000-000000000021";
    const OTHER_WZA_ID = "01900000-0000-7000-8000-000000000031";
    const INPOST_ID = "01900000-0000-7000-8000-000000000032";
    const pgDialect = new PgDialect();

    const makeFixtureCourierRows = (includeMatchingWza: boolean) => [
      {
        ...makeWzaIntegration(),
        id: OTHER_WZA_ID,
        name: "WzA Konto B",
        parentIntegrationId: OTHER_MARKETPLACE_ID,
        config: { linkedMarketplaceIntegrationId: OTHER_MARKETPLACE_ID },
      },
      {
        id: INPOST_ID,
        accountId: ACCOUNT_ID,
        type: "COURIER",
        provider: "INPOST",
        status: "ACTIVE",
        parentIntegrationId: null,
        config: { sandbox: true },
        encryptedCredentials: VAULT.encrypt({
          organizationId: "org-1",
          token: "inpost-tok",
        }),
      },
      ...(includeMatchingWza
        ? [
            {
              ...makeWzaIntegration(),
              parentIntegrationId: MARKETPLACE_ID,
            },
          ]
        : []),
    ];

    const filterCourierRows = (
      rows: ReturnType<typeof makeFixtureCourierRows>,
      whereClause: SQL | undefined,
    ) => {
      if (!whereClause) {
        return rows;
      }
      const query = pgDialect.sqlToQuery(whereClause);
      return rows.filter((row) => {
        if (
          query.sql.includes('"parent_integration_id" =') &&
          !query.params.includes(row.parentIntegrationId)
        ) {
          return false;
        }
        if (
          query.sql.includes('"provider" =') &&
          !query.params.includes(row.provider)
        ) {
          return false;
        }
        if (
          query.sql.includes('"status" =') &&
          !query.params.includes(row.status)
        ) {
          return false;
        }
        return true;
      });
    };

    let stepOmitted = 0;
    const omittedDb = {
      select: vi.fn().mockImplementation(() => {
        stepOmitted += 1;
        const currentStep = stepOmitted;
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation((whereClause?: SQL) => {
              const rows =
                currentStep === 1
                  ? [makeOrder()]
                  : currentStep === 4
                    ? [makeMarketplaceIntegration()]
                    : currentStep === 5
                      ? filterCourierRows(
                          makeFixtureCourierRows(false),
                          whereClause,
                        )
                      : [];
              return Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              });
            }),
          }),
        };
      }),
    } as unknown as DbClient;

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        u.endsWith("/shipment-management/shipments/create-commands") &&
        init?.method === "POST"
      ) {
        const parsed = JSON.parse(String(init.body)) as { commandId: string };
        return new Response(
          JSON.stringify({
            commandId: parsed.commandId,
            status: "SUCCESS",
            shipmentId: "wza-matched-parent-uuid",
          }),
          { status: 201 },
        );
      }
      if (
        u.endsWith("/shipment-management/shipments/wza-matched-parent-uuid")
      ) {
        return new Response(
          JSON.stringify({
            id: "wza-matched-parent-uuid",
            carrier: "DPD",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-MATCH-1" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4 match"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };
    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    await expect(
      createCourierShipment(
        {
          db: omittedDb,
          vault: VAULT,
          registry,
        },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-1:0",
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toMatchObject({
      type: "CourierNotFoundError",
      nonRetryable: true,
    });

    // Matching-parent control: returns the WzA courier bound to MARKETPLACE_ID
    let stepMatched = 0;
    const matchedDb = {
      select: vi.fn().mockImplementation(() => {
        stepMatched += 1;
        const currentStep = stepMatched;
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation((whereClause?: SQL) => {
              const rows =
                currentStep === 1
                  ? [makeOrder()]
                  : currentStep === 4 || currentStep === 6
                    ? [makeMarketplaceIntegration()]
                    : currentStep === 5
                      ? filterCourierRows(
                          makeFixtureCourierRows(true),
                          whereClause,
                        )
                      : [];
              return Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              });
            }),
          }),
        };
      }),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockReturnValue({
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "cmd-matched-1" }]),
          }),
          returning: vi.fn().mockResolvedValue([{ id: "ship-matched-1" }]),
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const matchedResult = await createCourierShipment(
      {
        db: matchedDb,
        vault: VAULT,
        registry,
      },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        dimensions: {
          lengthMm: 300,
          widthMm: 200,
          heightMm: 100,
          weightKg: 1,
        },
      },
    );
    expect(matchedResult.shipmentId).toBe("wza-matched-parent-uuid");

    let stepInactive = 0;
    const inactiveDb = {
      select: vi.fn().mockImplementation(() => {
        stepInactive += 1;
        const rows =
          stepInactive === 1
            ? [makeOrder()]
            : stepInactive === 4
              ? [makeMarketplaceIntegration()]
              : stepInactive === 5
                ? [
                    {
                      ...makeWzaIntegration(),
                      status: "INACTIVE",
                      parentIntegrationId: MARKETPLACE_ID,
                    },
                  ]
                : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(rows),
          }),
        };
      }),
    } as unknown as DbClient;

    await expect(
      createCourierShipment(
        {
          db: inactiveDb,
          vault: VAULT,
          registry,
        },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-1:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toMatchObject({
      type: "CourierIneligibleError",
      nonRetryable: true,
    });
  });

  it("keeps shipment_commands IN_PROGRESS when Allegro polling exceeds 15s and resumes via GET without re-POSTing", async () => {
    const origSetTimeout = globalThis.setTimeout;
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      cb: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms === 1000 && typeof cb === "function") {
        cb(...args);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return origSetTimeout(cb, ms, ...args);
    }) as typeof setTimeout);
    try {
      let cmdRow: CommandRecord | null = null;
      let postCount = 0;
      let postedCommandId: string | null = null;
      const getCommandIds: string[] = [];

      const mockFetcher: typeof fetch = async (url, init) => {
        const u = url.toString();
        if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
          return new Response(JSON.stringify({ shipments: [] }), {
            status: 200,
          });
        }
        if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
          return new Response(
            JSON.stringify({
              suggestedInput: {
                deliveryMethodId: "dpd-method",
                sender: {
                  name: "Allegro Magazyn",
                  street: "Magazynowa 5",
                  postCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
              },
              deliveryOptions: [
                {
                  deliveryMethodId: "dpd-method",
                  name: "Allegro Kurier DPD",
                  carrierId: "DPD",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (
          u.endsWith("/shipment-management/shipments/create-commands") &&
          init?.method === "POST"
        ) {
          postCount += 1;
          const parsed = JSON.parse(String(init.body)) as { commandId: string };
          postedCommandId = parsed.commandId;
          return new Response(
            JSON.stringify({
              commandId: parsed.commandId,
              status: "IN_PROGRESS",
            }),
            { status: 201 },
          );
        }
        if (u.includes("/shipment-management/shipments/create-commands/")) {
          const commandId = u.split("/").pop() ?? "";
          getCommandIds.push(commandId);
          // First 15 polls (attempt 1) return IN_PROGRESS; retry (poll 16+) returns SUCCESS
          if (getCommandIds.length <= 15) {
            return new Response(
              JSON.stringify({
                commandId: postedCommandId,
                status: "IN_PROGRESS",
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              commandId: postedCommandId,
              status: "SUCCESS",
              shipmentId: "wza-resumed-uuid",
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/shipment-management/shipments/wza-resumed-uuid")) {
          return new Response(
            JSON.stringify({
              id: "wza-resumed-uuid",
              carrier: "DPD",
              packages: [
                {
                  transportingInfo: [
                    { carrierId: "DPD", carrierWaybill: "DPD-RESUMED-1" },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/shipment-management/label")) {
          return new Response(Buffer.from("%PDF-1.4 resumed"), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        throw new Error(`Unexpected URL: ${u}`);
      };

      let selectCall = 0;
      const db = {
        select: vi.fn().mockImplementation(() => {
          selectCall += 1;
          // Per createCourierShipment call:
          // 1: orders, 2: existingByIdempotency, 3: existingActiveForOrder,
          // 4: orderIntegration, 5: courierIntegration, 6: linkedMarketplace, 7: shipmentCommands
          const stepInAttempt = ((selectCall - 1) % 7) + 1;
          const rows =
            stepInAttempt === 1
              ? [makeOrder()]
              : stepInAttempt === 4 || stepInAttempt === 6
                ? [makeMarketplaceIntegration()]
                : stepInAttempt === 5
                  ? [
                      {
                        ...makeWzaIntegration(),
                        parentIntegrationId: MARKETPLACE_ID,
                      },
                    ]
                  : stepInAttempt === 7 && cmdRow
                    ? [cmdRow]
                    : [];
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockImplementation(() => {
                if (stepInAttempt === 6 || stepInAttempt === 7) {
                  return { limit: vi.fn().mockResolvedValue(rows) };
                }
                return Object.assign(Promise.resolve(rows), {
                  limit: vi.fn().mockResolvedValue(rows),
                });
              }),
            }),
          };
        }),
        insert: vi.fn().mockImplementation(() => ({
          values: vi
            .fn()
            .mockImplementation((vals: Record<string, unknown>) => {
              if ("commandId" in vals) {
                cmdRow = {
                  id: "cmd-row-1",
                  accountId: String(vals.accountId),
                  orderId: String(vals.orderId),
                  integrationId: String(vals.integrationId),
                  dispatchIdempotencyKey: String(vals.dispatchIdempotencyKey),
                  packageIndex: Number(vals.packageIndex),
                  commandId: String(vals.commandId),
                  status: String(vals.status),
                  externalShipmentId: null,
                  carrierId: null,
                  trackingNumbers: [],
                  errorMessage: null,
                };
                return {
                  onConflictDoNothing: vi.fn().mockReturnValue({
                    returning: vi.fn().mockResolvedValue([cmdRow]),
                  }),
                };
              }
              return {
                returning: vi
                  .fn()
                  .mockResolvedValue([{ id: "ship-resumed-1" }]),
              };
            }),
        })),
        update: vi.fn().mockImplementation(() => ({
          set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
            if (cmdRow && "status" in vals) {
              cmdRow = {
                ...cmdRow,
                status: String(vals.status),
                externalShipmentId:
                  typeof vals.externalShipmentId === "string"
                    ? vals.externalShipmentId
                    : cmdRow.externalShipmentId,
                errorMessage:
                  typeof vals.errorMessage === "string"
                    ? vals.errorMessage
                    : null,
              };
            }
            return {
              where: vi.fn().mockResolvedValue([]),
            };
          }),
        })),
        transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            select: vi.fn().mockReturnValue({
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  for: vi.fn().mockReturnValue({
                    limit: vi
                      .fn()
                      .mockResolvedValue([makeMarketplaceIntegration()]),
                  }),
                }),
              }),
            }),
          }),
        ),
      } as unknown as DbClient;

      const registry = new IntegrationRegistry();
      registry.registerMarketplace(
        new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
      );
      registry.registerCourier(
        new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
      );

      // Attempt 1: stays IN_PROGRESS for all 15 polls -> throws retryable 503, leaves cmdRow.status = "IN_PROGRESS"
      await expect(
        createCourierShipment(
          { db, vault: VAULT, registry },
          {
            orderId: ORDER_ID,
            idempotencyKey: "shipment:order-1:0",
            courierIntegrationId: WZA_ID,
            dimensions: {
              lengthMm: 300,
              widthMm: 200,
              heightMm: 100,
              weightKg: 1,
            },
          },
        ),
      ).rejects.toMatchObject({
        status: 503,
      });

      expect(postCount).toBe(1);
      expect(postedCommandId).toBeTruthy();
      expect(getCommandIds).toHaveLength(15);
      expect(getCommandIds.every((id) => id === postedCommandId)).toBe(true);
      expect(cmdRow?.status).toBe("IN_PROGRESS");

      // Attempt 2: resumes via GET /create-commands/{commandId} without re-POSTing
      const result = await createCourierShipment(
        { db, vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-1:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      );

      expect(postCount).toBe(1);
      expect(getCommandIds).toHaveLength(16);
      expect(getCommandIds[15]).toBe(postedCommandId);
      expect(result.shipmentId).toBe("wza-resumed-uuid");
      expect(result.trackingNumber).toBe("DPD-RESUMED-1");
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("recovers via GET when Allegro POST /create-commands returns 400 'Zlecenie o podanym ID już istnieje w systemie'", async () => {
    let cmdRow: CommandRecord | null = null;
    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        u.endsWith("/shipment-management/shipments/create-commands") &&
        init?.method === "POST"
      ) {
        return new Response(
          JSON.stringify({
            errors: [
              {
                code: "ValidationError",
                userMessage: "Zlecenie o podanym ID już istnieje w systemie",
              },
            ],
          }),
          { status: 400 },
        );
      }
      if (u.includes("/shipment-management/shipments/create-commands/")) {
        const commandId = u.split("/").pop() ?? "";
        return new Response(
          JSON.stringify({
            commandId,
            status: "SUCCESS",
            shipmentId: "wza-recovered-uuid",
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-recovered-uuid")) {
        return new Response(
          JSON.stringify({
            id: "wza-recovered-uuid",
            carrier: "DPD",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-REC-1" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4 recovered"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [makeOrder()]
            : selectStep === 4 || selectStep === 6
              ? [makeMarketplaceIntegration()]
              : selectStep === 5
                ? [
                    {
                      ...makeWzaIntegration(),
                      parentIntegrationId: MARKETPLACE_ID,
                    },
                  ]
                : selectStep === 7 && cmdRow
                  ? [cmdRow]
                  : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() => {
              if (selectStep === 6 || selectStep === 7) {
                return { limit: vi.fn().mockResolvedValue(rows) };
              }
              return Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              });
            }),
          }),
        };
      }),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("commandId" in vals) {
            cmdRow = {
              id: "cmd-rec-1",
              accountId: String(vals.accountId),
              orderId: String(vals.orderId),
              integrationId: String(vals.integrationId),
              dispatchIdempotencyKey: String(vals.dispatchIdempotencyKey),
              packageIndex: Number(vals.packageIndex),
              commandId: String(vals.commandId),
              status: String(vals.status),
              externalShipmentId: null,
              carrierId: null,
              trackingNumbers: [],
              errorMessage: null,
            };
            return {
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([cmdRow]),
              }),
            };
          }
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-rec-1" }]),
          };
        }),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        courierIntegrationId: WZA_ID,
        dimensions: { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
      },
    );

    expect(result.shipmentId).toBe("wza-recovered-uuid");
    expect(result.trackingNumber).toBe("DPD-REC-1");
  });

  it("rotates commandId for a new dispatchWorkflowId when prior shipment_commands row ended in ERROR", async () => {
    const failedCmdRow: CommandRecord = {
      id: "cmd-err-1",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: WZA_ID,
      dispatchIdempotencyKey: "shipment:order-1:0",
      packageIndex: 0,
      commandId: "10008c30-f763-45a5-afa2-7d673ab87694",
      status: "ERROR",
      externalShipmentId: null,
      carrierId: null,
      trackingNumbers: [],
      errorMessage: "Previous error",
    };

    const postedCommandIds: string[] = [];
    const insertedCommandKeys: string[] = [];

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        u.endsWith("/shipment-management/shipments/create-commands") &&
        init?.method === "POST"
      ) {
        const parsed = JSON.parse(String(init.body)) as { commandId: string };
        postedCommandIds.push(parsed.commandId);
        return new Response(
          JSON.stringify({
            commandId: parsed.commandId,
            status: "SUCCESS",
            shipmentId: "wza-fresh-uuid",
          }),
          { status: 201 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-fresh-uuid")) {
        return new Response(
          JSON.stringify({
            id: "wza-fresh-uuid",
            carrier: "DPD",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-FRESH-1" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4 fresh"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [makeOrder()]
            : selectStep === 4 || selectStep === 6
              ? [makeMarketplaceIntegration()]
              : selectStep === 5
                ? [
                    {
                      ...makeWzaIntegration(),
                      parentIntegrationId: MARKETPLACE_ID,
                    },
                  ]
                : selectStep === 7
                  ? [failedCmdRow]
                  : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() => {
              if (selectStep === 6 || selectStep === 7 || selectStep === 8) {
                return { limit: vi.fn().mockResolvedValue(rows) };
              }
              return Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              });
            }),
          }),
        };
      }),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("commandId" in vals) {
            insertedCommandKeys.push(String(vals.dispatchIdempotencyKey));
            return {
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([
                  {
                    ...failedCmdRow,
                    id: "cmd-fresh-1",
                    dispatchIdempotencyKey: String(vals.dispatchIdempotencyKey),
                    commandId: String(vals.commandId),
                    status: "PENDING",
                  },
                ]),
              }),
            };
          }
          return {
            returning: vi.fn().mockResolvedValue([{ id: "ship-fresh-1" }]),
          };
        }),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        dispatchWorkflowId: "shipment-dispatch:acc-1:retry-wf-999",
        courierIntegrationId: WZA_ID,
        dimensions: { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
      },
    );

    expect(insertedCommandKeys).toEqual(["shipment:order-1:0:attempt:1"]);
    expect(postedCommandIds).toHaveLength(1);
    expect(postedCommandIds[0]).not.toBe(failedCmdRow.commandId);
    expect(result.shipmentId).toBe("wza-fresh-uuid");
  });

  it("reuses existing IN_PROGRESS replacement command across workflows without rotating again", async () => {
    const failedCmdRow: CommandRecord = {
      id: "cmd-err-base",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: WZA_ID,
      dispatchIdempotencyKey: "shipment:order-1:0",
      packageIndex: 0,
      commandId: "10008c30-f763-45a5-afa2-7d673ab87694",
      status: "ERROR",
      externalShipmentId: null,
      carrierId: null,
      trackingNumbers: [],
      errorMessage: "Previous error",
    };
    const pendingReplacementRow: CommandRecord = {
      id: "cmd-attempt-1",
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      integrationId: WZA_ID,
      dispatchIdempotencyKey: "shipment:order-1:0:attempt:1",
      packageIndex: 0,
      commandId: "20008c30-f763-45a5-afa2-7d673ab87694",
      status: "IN_PROGRESS",
      externalShipmentId: null,
      carrierId: null,
      trackingNumbers: [],
      errorMessage: null,
    };

    let postCount = 0;
    const polledIds: string[] = [];
    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
              },
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        u.endsWith("/shipment-management/shipments/create-commands") &&
        init?.method === "POST"
      ) {
        postCount += 1;
        throw new Error("Should not re-POST");
      }
      if (u.includes("/shipment-management/shipments/create-commands/")) {
        const commandId = u.split("/").pop() ?? "";
        polledIds.push(commandId);
        return new Response(
          JSON.stringify({
            commandId,
            status: "SUCCESS",
            shipmentId: "wza-reused-attempt-1",
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/shipments/wza-reused-attempt-1")) {
        return new Response(
          JSON.stringify({
            id: "wza-reused-attempt-1",
            carrier: "DPD",
            packages: [
              {
                transportingInfo: [
                  { carrierId: "DPD", carrierWaybill: "DPD-REUSE-1" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/shipment-management/label")) {
        return new Response(Buffer.from("%PDF-1.4 reuse"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [makeOrder()]
            : selectStep === 4 || selectStep === 6
              ? [makeMarketplaceIntegration()]
              : selectStep === 5
                ? [
                    {
                      ...makeWzaIntegration(),
                      parentIntegrationId: MARKETPLACE_ID,
                    },
                  ]
                : selectStep === 7
                  ? [failedCmdRow]
                  : selectStep === 8
                    ? [pendingReplacementRow]
                    : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() =>
              Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              }),
            ),
          }),
        };
      }),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "ship-reuse-1" }]),
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi
                    .fn()
                    .mockResolvedValue([makeMarketplaceIntegration()]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const result = await createCourierShipment(
      { db, vault: VAULT, registry },
      {
        orderId: ORDER_ID,
        idempotencyKey: "shipment:order-1:0",
        dispatchWorkflowId: "shipment-dispatch:acc-1:different-wf",
        courierIntegrationId: WZA_ID,
        dimensions: { lengthMm: 300, widthMm: 200, heightMm: 100, weightKg: 1 },
      },
    );

    expect(postCount).toBe(0);
    expect(polledIds).toEqual([pendingReplacementRow.commandId]);
    expect(result.shipmentId).toBe("wza-reused-attempt-1");
  });

  it("cancels ALLEGRO_WZA shipments using creation-time marketplace metadata and fails fast if unresolvable", async () => {
    const CREATED_MARKETPLACE_ID = "01900000-0000-7000-8000-000000000099";
    const cancelledShipmentIds: string[] = [];
    const updatedTables: Array<{ status: string }> = [];

    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (
        u.includes("/shipment-management/shipments/cancel-commands") &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          input?: { shipmentId?: string };
        };
        if (body.input?.shipmentId) {
          cancelledShipmentIds.push(body.input.shipmentId);
        }
        return new Response(
          JSON.stringify({ commandId: "cancel-1", status: "SUCCESS" }),
          { status: 201 },
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    };
    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    let selectStep = 0;
    const cancelDb = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [makeOrder()]
            : selectStep === 2
              ? [
                  {
                    metadata: {
                      linkedMarketplaceIntegrationId: CREATED_MARKETPLACE_ID,
                    },
                  },
                ]
              : [
                  {
                    ...makeMarketplaceIntegration(),
                    id: CREATED_MARKETPLACE_ID,
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() =>
              Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              }),
            ),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: { status: string }) => {
          updatedTables.push(vals);
          return { where: vi.fn().mockResolvedValue([]) };
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue([
                    {
                      ...makeMarketplaceIntegration(),
                      id: CREATED_MARKETPLACE_ID,
                    },
                  ]),
                }),
              }),
            }),
          }),
        }),
      ),
    } as unknown as DbClient;

    await cancelCourierShipment(
      {
        db: cancelDb,
        vault: VAULT,
        registry,
      },
      {
        orderId: ORDER_ID,
        shipmentId: "wza-rotated-ship-1",
        source: "ALLEGRO_WZA",
        createdByOperation: true,
        createdShipmentIds: ["wza-rotated-ship-1"],
        dispatchIdempotencyKey: "shipment:order-1:0",
      },
    );

    expect(cancelledShipmentIds).toEqual(["wza-rotated-ship-1"]);
    expect(updatedTables.every((u) => u.status === "CANCELLED")).toBe(true);

    // Fail-fast before local DB updates when creation-time marketplace cannot be resolved
    let missingSelectStep = 0;
    const missingUpdateSpy = vi.fn();
    const missingDb = {
      select: vi.fn().mockImplementation(() => {
        missingSelectStep += 1;
        const rows = missingSelectStep === 1 ? [makeOrder()] : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() =>
              Object.assign(Promise.resolve(rows), {
                limit: vi.fn().mockResolvedValue(rows),
              }),
            ),
          }),
        };
      }),
      update: missingUpdateSpy,
    } as unknown as DbClient;

    await expect(
      cancelCourierShipment(
        {
          db: missingDb,
          vault: VAULT,
          registry,
        },
        {
          orderId: ORDER_ID,
          shipmentId: "wza-rotated-ship-1",
          source: "ALLEGRO_WZA",
          createdByOperation: true,
          createdShipmentIds: ["wza-rotated-ship-1"],
          dispatchIdempotencyKey: "shipment:order-1:0",
        },
      ),
    ).rejects.toMatchObject({
      type: "CompensationMarketplaceNotFoundError",
      nonRetryable: true,
    });
    expect(missingUpdateSpy).not.toHaveBeenCalled();
  });

  it("does not hijack an IN_PROGRESS WzA command as ALLEGRO_EXISTING when checkout-forms returns a base64 shipment ID on retry", async () => {
    const timeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((cb: () => void) => {
        cb();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      });

    try {
      let attemptNumber = 0;
      let postedCommandId = "";
      let postCount = 0;
      const wzaUuid = "550e8400-e29b-41d4-a716-446655440099";
      const labelDownloadIds: string[][] = [];
      let cmdRow: CommandRecord | null = null;
      const insertedShipments: Array<Record<string, unknown>> = [];

      const mockFetcher: typeof fetch = async (url, init) => {
        const u = url.toString();
        if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
          if (attemptNumber === 1) {
            return new Response(JSON.stringify({ shipments: [] }), {
              status: 200,
            });
          }
          return new Response(
            JSON.stringify({
              shipments: [
                {
                  id: "QUxMRUdSTzpBRDA0V1ZOSkRDTTM0M0NGUg==",
                  waybill: "AD04WVNJDCM343CFR",
                  carrierId: "ALLEGRO",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
          return new Response(
            JSON.stringify({
              suggestedInput: {
                deliveryMethodId: "allegro-one-box",
                sender: {
                  name: "Allegro Magazyn",
                  street: "Magazynowa 5",
                  postCode: "00-001",
                  city: "Warszawa",
                  countryCode: "PL",
                },
              },
              deliveryOptions: [
                {
                  deliveryMethodId: "allegro-one-box",
                  name: "Allegro One Box",
                  carrierId: "ALLEGRO",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (
          u.endsWith("/shipment-management/shipments/create-commands") &&
          init?.method === "POST"
        ) {
          postCount += 1;
          const parsed = JSON.parse(String(init.body)) as { commandId: string };
          postedCommandId = parsed.commandId;
          return new Response(
            JSON.stringify({
              commandId: parsed.commandId,
              status: "IN_PROGRESS",
            }),
            { status: 201 },
          );
        }
        if (u.includes("/shipment-management/shipments/create-commands/")) {
          if (attemptNumber === 1) {
            return new Response(
              JSON.stringify({
                commandId: postedCommandId,
                status: "IN_PROGRESS",
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              commandId: postedCommandId,
              status: "SUCCESS",
              shipmentId: wzaUuid,
            }),
            { status: 200 },
          );
        }
        if (u.endsWith(`/shipment-management/shipments/${wzaUuid}`)) {
          return new Response(
            JSON.stringify({
              id: wzaUuid,
              carrier: "ALLEGRO",
              packages: [
                {
                  transportingInfo: [
                    {
                      carrierId: "ALLEGRO",
                      carrierWaybill: "AD04WVNJDCM343CFR",
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/shipment-management/label")) {
          const parsed = JSON.parse(String(init?.body)) as {
            shipmentIds: string[];
          };
          labelDownloadIds.push(parsed.shipmentIds);
          return new Response(Buffer.from("%PDF-1.4 recovered-race"), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        throw new Error(`Unexpected URL: ${u}`);
      };

      const makeDbForAttempt = () => {
        let selectCall = 0;
        const db = {
          select: vi.fn().mockImplementation(() => {
            selectCall += 1;
            const rows =
              attemptNumber === 1
                ? selectCall === 1
                  ? [makeOrder()]
                  : selectCall === 4 || selectCall === 6
                    ? [makeMarketplaceIntegration()]
                    : selectCall === 5
                      ? [
                          {
                            ...makeWzaIntegration(),
                            parentIntegrationId: MARKETPLACE_ID,
                          },
                        ]
                      : []
                : selectCall === 1
                  ? [makeOrder()]
                  : selectCall === 4 || selectCall === 7
                    ? [makeMarketplaceIntegration()]
                    : selectCall === 5 || selectCall === 8
                      ? cmdRow
                        ? [cmdRow]
                        : []
                      : selectCall === 6
                        ? [
                            {
                              ...makeWzaIntegration(),
                              parentIntegrationId: MARKETPLACE_ID,
                            },
                          ]
                        : [];
            return {
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockImplementation(() =>
                  Object.assign(Promise.resolve(rows), {
                    limit: vi.fn().mockResolvedValue(rows),
                  }),
                ),
              }),
            };
          }),
          insert: vi.fn().mockImplementation(() => ({
            values: vi
              .fn()
              .mockImplementation((vals: Record<string, unknown>) => {
                if ("commandId" in vals) {
                  cmdRow = {
                    id: "cmd-race-1",
                    accountId: String(vals.accountId),
                    orderId: String(vals.orderId),
                    integrationId: String(vals.integrationId),
                    dispatchIdempotencyKey: String(vals.dispatchIdempotencyKey),
                    packageIndex: Number(vals.packageIndex),
                    commandId: String(vals.commandId),
                    status: String(vals.status),
                    externalShipmentId: null,
                    carrierId: null,
                    trackingNumbers: [],
                    errorMessage: null,
                  };
                  return {
                    onConflictDoNothing: vi.fn().mockReturnValue({
                      returning: vi.fn().mockResolvedValue([cmdRow]),
                    }),
                  };
                }
                insertedShipments.push(vals);
                return {
                  returning: vi.fn().mockResolvedValue([{ id: "ship-race-1" }]),
                };
              }),
          })),
          update: vi.fn().mockImplementation(() => ({
            set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
              if (cmdRow && "status" in vals) {
                cmdRow = {
                  ...cmdRow,
                  status: String(vals.status),
                  externalShipmentId:
                    typeof vals.externalShipmentId === "string"
                      ? vals.externalShipmentId
                      : cmdRow.externalShipmentId,
                };
              }
              return {
                where: vi.fn().mockResolvedValue([]),
              };
            }),
          })),
          transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
            cb({
              select: vi.fn().mockReturnValue({
                from: vi.fn().mockReturnValue({
                  where: vi.fn().mockReturnValue({
                    for: vi.fn().mockReturnValue({
                      limit: vi
                        .fn()
                        .mockResolvedValue([makeMarketplaceIntegration()]),
                    }),
                  }),
                }),
              }),
            }),
          ),
        } as unknown as DbClient;
        return db;
      };

      const registry = new IntegrationRegistry();
      registry.registerMarketplace(
        new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
      );
      registry.registerCourier(
        new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
      );

      attemptNumber = 1;
      await expect(
        createCourierShipment(
          { db: makeDbForAttempt(), vault: VAULT, registry },
          {
            orderId: ORDER_ID,
            idempotencyKey: "shipment:order-race:0",
            courierIntegrationId: WZA_ID,
            dimensions: {
              lengthMm: 300,
              widthMm: 200,
              heightMm: 100,
              weightKg: 1,
            },
          },
        ),
      ).rejects.toMatchObject({ status: 503 });

      expect(cmdRow?.status).toBe("IN_PROGRESS");

      attemptNumber = 2;
      const result = await createCourierShipment(
        { db: makeDbForAttempt(), vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:order-race:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      );

      expect(postCount).toBe(1);
      expect(result.source).toBe("ALLEGRO_WZA");
      expect(result.shipmentId).toBe(wzaUuid);
      expect(result.trackingNumber).toBe("AD04WVNJDCM343CFR");
      expect(result.labelFormat).toBe("PDF");
      expect(labelDownloadIds).toEqual([]);
      expect(insertedShipments).toHaveLength(1);
      expect(insertedShipments[0]?.metadata).toMatchObject({
        source: "ALLEGRO_WZA",
        createdShipmentIds: [wzaUuid],
      });
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("fails explicitly without calling create command when receiver email or phone is missing", async () => {
    const createCalls: string[] = [];
    const mockFetcher: typeof fetch = async (url, init) => {
      const u = url.toString();
      if (u.endsWith("/order/checkout-forms/cf-order-1/shipments")) {
        return new Response(JSON.stringify({ shipments: [] }), { status: 200 });
      }
      if (u.endsWith("/shipment-management/delivery-proposals/cf-order-1")) {
        return new Response(
          JSON.stringify({
            suggestedInput: {
              deliveryMethodId: "dpd-method",
              credentialsId: null,
              sender: {
                name: "Allegro Magazyn",
                street: "Magazynowa 5",
                postCode: "00-001",
                city: "Warszawa",
                countryCode: "PL",
                email: "magazyn@example.test",
                phone: "+48600111222",
              },
              additionalServices: [],
              additionalProperties: {},
            },
            deliveryOptions: [
              {
                deliveryMethodId: "dpd-method",
                name: "Allegro Kurier DPD",
                carrierId: "DPD",
                additionalServices: [],
                additionalProperties: [],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (init?.method === "POST") {
        createCalls.push(u);
      }
      return new Response("unexpected", { status: 500 });
    };

    const makeContactTestDb = (orderRow: Record<string, unknown>): DbClient => {
      let step = 0;
      return {
        select: vi.fn().mockImplementation(() => ({
          from: vi.fn().mockImplementation(() => ({
            where: vi.fn().mockImplementation(() => {
              step += 1;
              const rows =
                step === 1
                  ? [orderRow]
                  : step === 2
                    ? []
                    : step === 3
                      ? []
                      : step === 4
                        ? [makeMarketplaceIntegration()]
                        : step === 5
                          ? [makeWzaIntegration()]
                          : step === 6
                            ? [makeMarketplaceIntegration()]
                            : [];
              return {
                limit: vi.fn().mockResolvedValue(rows),
                orderBy: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue(rows),
                }),
                then: (resolve: (val: unknown) => void) =>
                  Promise.resolve(rows).then(resolve),
              };
            }),
          })),
        })),
        transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            select: vi.fn().mockReturnValue({
              from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                  for: vi.fn().mockReturnValue({
                    limit: vi
                      .fn()
                      .mockResolvedValue([makeMarketplaceIntegration()]),
                  }),
                }),
              }),
            }),
          }),
        ),
      } as unknown as DbClient;
    };

    const registry = new IntegrationRegistry();
    registry.registerMarketplace(
      new AllegroMarketplaceAdapter({ fetcher: mockFetcher }),
    );
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    const noEmailOrder = makeOrder({
      customerEmail: null,
      deliveryAddress: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "10",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
        phoneNumber: "+48600100200",
      },
    });
    await expect(
      createCourierShipment(
        { db: makeContactTestDb(noEmailOrder), vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:missing-email:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toMatchObject({
      type: "MissingReceiverContactError",
      nonRetryable: true,
    });

    const noPhoneOrder = makeOrder({
      customerPhone: null,
      deliveryAddress: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "10",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
        email: "jan@example.test",
      },
    });
    await expect(
      createCourierShipment(
        { db: makeContactTestDb(noPhoneOrder), vault: VAULT, registry },
        {
          orderId: ORDER_ID,
          idempotencyKey: "shipment:missing-phone:0",
          courierIntegrationId: WZA_ID,
          dimensions: {
            lengthMm: 300,
            widthMm: 200,
            heightMm: 100,
            weightKg: 1,
          },
        },
      ),
    ).rejects.toMatchObject({
      type: "MissingReceiverContactError",
      nonRetryable: true,
    });

    expect(createCalls).toEqual([]);
  });
});
