import { describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationType,
  type WzaDeliveryProposalsResponse,
} from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import { CredentialVault } from "@openbase/security";
import { InMemoryObjectStorage } from "@openbase/storage";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../src/lib/errors/domain-errors";
import { createDrizzleIntegrationsService } from "../../src/services/integrations.service";
import { createDrizzleShipmentsService } from "../../src/services/shipments.service";
import { createJwtTestContext } from "../routes/v1/test-helpers";

const AUTH: AuthContext = {
  accountId: "550e8400-e29b-41d4-a716-446655440000",
  actorId: "admin-1",
  actorType: "user",
  role: "admin",
  scopes: ["integrations:write", "shipments:read", "shipments:create"],
};

const MARKETPLACE_ID = "550e8400-e29b-41d4-a716-446655440010";
const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const WZA_ID = "550e8400-e29b-41d4-a716-446655440030";
const VAULT = new CredentialVault(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

function createMockIntegrationsDb(
  linkedRow: Record<string, unknown> | null,
  siblingRow: Record<string, unknown> | null = null,
) {
  let selectStep = 0;
  const tx = {
    select: vi.fn().mockImplementation(() => {
      selectStep += 1;
      const rows =
        selectStep === 1
          ? linkedRow
            ? [linkedRow]
            : []
          : siblingRow
            ? [siblingRow]
            : [];
      return {
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockImplementation(() =>
              Object.assign(Promise.resolve(rows), {
                for: vi.fn().mockResolvedValue(rows),
              }),
            ),
          }),
        }),
      };
    }),
    insert: vi.fn().mockImplementation(() => ({
      values: vi.fn().mockImplementation(() => ({
        returning: vi.fn().mockResolvedValue([
          {
            id: WZA_ID,
            accountId: AUTH.accountId,
            name: "WzA",
            type: "COURIER",
            provider: "ALLEGRO_WZA",
            status: "ACTIVE",
            config: {
              linkedMarketplaceIntegrationId: MARKETPLACE_ID,
            },
            lastSyncAt: null,
            createdAt: new Date("2026-12-06T00:00:00Z"),
            updatedAt: new Date("2026-12-06T00:00:00Z"),
          },
        ]),
      })),
    })),
  };

  return {
    transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
      cb(tx),
    ),
  } as unknown as DbClient;
}

describe("ALLEGRO_WZA Integrations & Delivery Proposals", () => {
  it("rejects ALLEGRO_WZA creation when linkedMarketplaceIntegrationId is missing or inactive", async () => {
    const db = createMockIntegrationsDb(null);
    const service = createDrizzleIntegrationsService(db, () => VAULT);

    await expect(
      service.createIntegration(AUTH, {
        name: "WzA",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        credentials: {
          mode: "LINKED_MARKETPLACE",
          linkedMarketplaceIntegrationId: MARKETPLACE_ID,
        },
        config: {
          linkedMarketplaceIntegrationId: MARKETPLACE_ID,
        },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("rejects ALLEGRO_WZA creation when codIban fails Mod-97 syntax check", async () => {
    const db = createMockIntegrationsDb({
      id: MARKETPLACE_ID,
      type: "MARKETPLACE",
      provider: "ALLEGRO",
      status: "ACTIVE",
    });
    const service = createDrizzleIntegrationsService(db, () => VAULT);

    await expect(
      service.createIntegration(AUTH, {
        name: "WzA",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        credentials: {
          mode: "LINKED_MARKETPLACE",
          linkedMarketplaceIntegrationId: MARKETPLACE_ID,
        },
        config: {
          linkedMarketplaceIntegrationId: MARKETPLACE_ID,
          codIban: "PL00000000000000000000000000",
        },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("creates ALLEGRO_WZA integration when linked to an active ALLEGRO marketplace of the same account", async () => {
    const db = createMockIntegrationsDb({
      id: MARKETPLACE_ID,
      type: "MARKETPLACE",
      provider: "ALLEGRO",
      status: "ACTIVE",
    });
    const service = createDrizzleIntegrationsService(db, () => VAULT);

    const created = await service.createIntegration(AUTH, {
      name: "WzA",
      type: IntegrationType.COURIER,
      provider: CoreIntegrationProvider.ALLEGRO_WZA,
      credentials: {
        mode: "LINKED_MARKETPLACE",
        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      },
      config: {
        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
        codIban: "PL61109010140000071219812874",
      },
    });

    expect(created.provider).toBe("ALLEGRO_WZA");
    expect(created.type).toBe(IntegrationType.COURIER);
  });

  it("fetches delivery proposals via linked marketplace credentials", async () => {
    const encrypted = VAULT.encrypt({
      accessToken: "linked-token",
      baseUrl: "https://api.allegro.mock",
    });

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: ORDER_ID,
                  externalOrderId: "cf-999",
                  integrationId: MARKETPLACE_ID,
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: MARKETPLACE_ID,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                  },
                ]
              : selectStep === 3
                ? [
                    {
                      id: WZA_ID,
                      accountId: AUTH.accountId,
                      type: "COURIER",
                      provider: "ALLEGRO_WZA",
                      status: "ACTIVE",
                      parentIntegrationId: MARKETPLACE_ID,
                      config: {
                        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                      },
                    },
                  ]
                : [
                    {
                      id: MARKETPLACE_ID,
                      accountId: AUTH.accountId,
                      type: "MARKETPLACE",
                      provider: "ALLEGRO",
                      status: "ACTIVE",
                      encryptedCredentials: encrypted,
                      config: {},
                    },
                  ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      transaction: vi.fn(),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({
        fetcher: async () =>
          new Response(
            JSON.stringify({
              suggestedInput: {
                deliveryMethodId: "method-dpd",
                cashOnDelivery: { amount: "99.00", currency: "PLN" },
                additionalServices: ["sendingAtPoint"],
              },
              deliveryOptions: [
                {
                  deliveryMethodId: "method-dpd",
                  name: "Allegro Kurier DPD",
                  carrierId: "DPD",
                  owner: "ALLEGRO",
                  packageTypes: ["PACKAGE"],
                  cashOnDelivery: {
                    limit: { amount: "5000.00", currency: "PLN" },
                    forceRequireIban: true,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      }),
    );

    const service = createDrizzleShipmentsService(
      db,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );

    const proposals = await service.getWzaDeliveryProposals(AUTH, ORDER_ID);
    expect(proposals.supportsMultiPackage).toBe(true);
    expect(proposals.suggestedInput.cashOnDelivery?.amount).toBe("99.00");
    expect(proposals.deliveryOptions[0]?.carrierId).toBe("DPD");
  });

  it("exposes GET /api/v1/orders/:orderId/wza/delivery-proposals route", async () => {
    const mockProposals: WzaDeliveryProposalsResponse = {
      orderId: ORDER_ID,
      wzaIntegrationId: WZA_ID,
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      supportsMultiPackage: false,
      suggestedInput: {
        deliveryMethodId: "method-inpost",
        credentialsId: null,
        cashOnDelivery: null,
        insurance: null,
        additionalServices: [],
        additionalProperties: {},
      },
      deliveryOptions: [],
    };

    const ctx = await createJwtTestContext();
    const token = await ctx.signUserToken({
      role: "admin",
      scopes: ["shipments:read"],
    });
    const app = await ctx.createApp({
      shipments: {
        dispatchShipment: vi.fn(),
        getDispatchStatus: vi.fn(),
        getShipmentLabel: vi.fn(),
        getBatchShipmentLabelsPdf: vi.fn(),
        getTrackingStatus: vi.fn(),
        getWzaDeliveryProposals: vi.fn().mockResolvedValue(mockProposals),
        cancelShipment: vi.fn(),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${ORDER_ID}/wza/delivery-proposals`,
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(mockProposals);
    await app.close();
  });

  it("exposes POST /api/v1/shipments/:orderId/cancel with shipments:cancel scope", async () => {
    const ctx = await createJwtTestContext();
    const token = await ctx.signUserToken({
      role: "manager",
      scopes: ["shipments:cancel"],
    });
    const app = await ctx.createApp({
      shipments: {
        dispatchShipment: vi.fn(),
        getDispatchStatus: vi.fn(),
        getShipmentLabel: vi.fn(),
        getBatchShipmentLabelsPdf: vi.fn(),
        getTrackingStatus: vi.fn(),
        getWzaDeliveryProposals: vi.fn(),
        cancelShipment: vi.fn().mockResolvedValue({
          orderId: ORDER_ID,
          cancelledShipmentIds: ["wza-ship-1", "wza-ship-2"],
          status: "CANCELLED",
        }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/shipments/${ORDER_ID}/cancel`,
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      orderId: ORDER_ID,
      cancelledShipmentIds: ["wza-ship-1", "wza-ship-2"],
      status: "CANCELLED",
    });
    await app.close();
  });

  it("fetches WzA tracking using carrierId and multi-package waybills from metadata", async () => {
    const encrypted = VAULT.encrypt({
      accessToken: "linked-token",
      baseUrl: "https://api.allegro.mock",
    });

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: "ship-row-1",
                  accountId: AUTH.accountId,
                  orderId: ORDER_ID,
                  integrationId: WZA_ID,
                  carrier: "DPD",
                  externalShipmentId: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                  trackingNumber: "DPD-001",
                  updatedAt: new Date("2026-12-06T12:00:00Z"),
                  metadata: {
                    source: "ALLEGRO_WZA",
                    packages: [
                      { carrierId: "DPD", carrierWaybill: "DPD-001" },
                      { carrierId: "DPD", carrierWaybill: "DPD-002" },
                    ],
                  },
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    provider: "ALLEGRO_WZA",
                    config: {
                      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                    },
                  },
                ]
              : [
                  {
                    id: MARKETPLACE_ID,
                    accountId: AUTH.accountId,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                    encryptedCredentials: encrypted,
                    config: {},
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue(rows),
              }),
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      transaction: vi.fn(),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({
        fetcher: async (url) => {
          expect(url.toString()).toBe(
            "https://api.allegro.mock/order/carriers/DPD/tracking?waybill=DPD-001&waybill=DPD-002",
          );
          return new Response(
            JSON.stringify({
              carrierId: "DPD",
              waybills: [
                {
                  waybill: "DPD-001",
                  trackingDetails: {
                    statuses: [
                      {
                        occurredAt: "2026-12-06T14:00:00Z",
                        code: "DELIVERED",
                        description: "Doręczona",
                      },
                    ],
                  },
                },
                {
                  waybill: "DPD-002",
                  trackingDetails: {
                    statuses: [
                      {
                        occurredAt: "2026-12-06T14:05:00Z",
                        code: "DELIVERED",
                        description: "Doręczona",
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      }),
    );

    const service = createDrizzleShipmentsService(
      db,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );

    const result = await service.getTrackingStatus(AUTH, ORDER_ID);
    expect(result.carrier).toBe("DPD");
    expect(result.tracking.status).toBe("DELIVERED");
    expect(result.tracking.isDelivered).toBe(true);
  });

  it("refreshes pending waybill from transportingInfo and returns PENDING cleanly when still empty", async () => {
    const encrypted = VAULT.encrypt({
      accessToken: "linked-token",
      baseUrl: "https://api.allegro.mock",
    });

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: "ship-row-2",
                  accountId: AUTH.accountId,
                  orderId: ORDER_ID,
                  integrationId: WZA_ID,
                  carrier: "INPOST",
                  externalShipmentId: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                  trackingNumber: "PENDING",
                  updatedAt: new Date("2026-12-06T12:00:00Z"),
                  metadata: {
                    source: "ALLEGRO_WZA",
                    createdShipmentIds: [
                      "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                    ],
                    packages: [{ carrierId: "INPOST", carrierWaybill: null }],
                  },
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    provider: "ALLEGRO_WZA",
                    config: {
                      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                    },
                  },
                ]
              : [
                  {
                    id: MARKETPLACE_ID,
                    accountId: AUTH.accountId,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                    encryptedCredentials: encrypted,
                    config: {},
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue(rows),
              }),
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      transaction: vi.fn(),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({
        fetcher: async () =>
          new Response(
            JSON.stringify({
              id: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
              carrier: "INPOST",
              packages: [
                {
                  transportingInfo: [
                    { carrierId: "INPOST", carrierWaybill: "" },
                  ],
                },
              ],
            }),
            { status: 200 },
          ),
      }),
    );

    const service = createDrizzleShipmentsService(
      db,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );

    const result = await service.getTrackingStatus(AUTH, ORDER_ID);
    expect(result.tracking.trackingNumber).toBe("PENDING");
    expect(result.tracking.status).toBe("PENDING");
    expect(result.tracking.isDelivered).toBe(false);
  });

  it("fetches WzA tracking using carrierId and multi-package waybills from metadata", async () => {
    const encrypted = VAULT.encrypt({
      accessToken: "linked-token",
      baseUrl: "https://api.allegro.mock",
    });

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: "ship-row-1",
                  accountId: AUTH.accountId,
                  orderId: ORDER_ID,
                  integrationId: WZA_ID,
                  carrier: "DPD",
                  externalShipmentId: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                  trackingNumber: "DPD-001",
                  updatedAt: new Date("2026-12-06T12:00:00Z"),
                  metadata: {
                    source: "ALLEGRO_WZA",
                    packages: [
                      { carrierId: "DPD", carrierWaybill: "DPD-001" },
                      { carrierId: "DPD", carrierWaybill: "DPD-002" },
                    ],
                  },
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    provider: "ALLEGRO_WZA",
                    config: {
                      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                    },
                  },
                ]
              : [
                  {
                    id: MARKETPLACE_ID,
                    accountId: AUTH.accountId,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                    encryptedCredentials: encrypted,
                    config: {},
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue(rows),
              }),
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      transaction: vi.fn(),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({
        fetcher: async (url) => {
          expect(url.toString()).toBe(
            "https://api.allegro.mock/order/carriers/DPD/tracking?waybill=DPD-001&waybill=DPD-002",
          );
          return new Response(
            JSON.stringify({
              carrierId: "DPD",
              waybills: [
                {
                  waybill: "DPD-001",
                  trackingDetails: {
                    statuses: [
                      {
                        occurredAt: "2026-12-06T14:00:00Z",
                        code: "DELIVERED",
                        description: "Doręczona",
                      },
                    ],
                  },
                },
                {
                  waybill: "DPD-002",
                  trackingDetails: {
                    statuses: [
                      {
                        occurredAt: "2026-12-06T14:05:00Z",
                        code: "DELIVERED",
                        description: "Doręczona",
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      }),
    );

    const service = createDrizzleShipmentsService(
      db,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );

    const result = await service.getTrackingStatus(AUTH, ORDER_ID);
    expect(result.carrier).toBe("DPD");
    expect(result.tracking.status).toBe("DELIVERED");
    expect(result.tracking.isDelivered).toBe(true);
  });

  it("refreshes pending waybill from transportingInfo and returns PENDING cleanly when still empty", async () => {
    const encrypted = VAULT.encrypt({
      accessToken: "linked-token",
      baseUrl: "https://api.allegro.mock",
    });

    let selectStep = 0;
    const db = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: "ship-row-2",
                  accountId: AUTH.accountId,
                  orderId: ORDER_ID,
                  integrationId: WZA_ID,
                  carrier: "INPOST",
                  externalShipmentId: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                  trackingNumber: "PENDING",
                  updatedAt: new Date("2026-12-06T12:00:00Z"),
                  metadata: {
                    source: "ALLEGRO_WZA",
                    createdShipmentIds: [
                      "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
                    ],
                    packages: [{ carrierId: "INPOST", carrierWaybill: null }],
                  },
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    provider: "ALLEGRO_WZA",
                    config: {
                      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                    },
                  },
                ]
              : [
                  {
                    id: MARKETPLACE_ID,
                    accountId: AUTH.accountId,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                    encryptedCredentials: encrypted,
                    config: {},
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              orderBy: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue(rows),
              }),
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      transaction: vi.fn(),
    } as unknown as DbClient;

    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({
        fetcher: async () =>
          new Response(
            JSON.stringify({
              id: "029db5f7-34c7-4988-bc87-2a6dd755a9c5",
              carrier: "INPOST",
              packages: [
                {
                  transportingInfo: [
                    { carrierId: "INPOST", carrierWaybill: "" },
                  ],
                },
              ],
            }),
            { status: 200 },
          ),
      }),
    );

    const service = createDrizzleShipmentsService(
      db,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );

    const result = await service.getTrackingStatus(AUTH, ORDER_ID);
    expect(result.tracking.trackingNumber).toBe("PENDING");
    expect(result.tracking.status).toBe("PENDING");
    expect(result.tracking.isDelivered).toBe(false);
  });

  it("exposes WzA protocol PDF, pickup-proposals, and pickups routes", async () => {
    const ctx = await createJwtTestContext();
    const token = await ctx.signUserToken({
      role: "admin",
      scopes: ["shipments:read", "shipments:create"],
    });

    const pickupAddress = {
      name: "Magazyn",
      street: "Prosta",
      buildingNumber: "10",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    };

    const app = await ctx.createApp({
      shipments: {
        dispatchShipment: vi.fn(),
        getDispatchStatus: vi.fn(),
        getShipmentLabel: vi.fn(),
        getBatchShipmentLabelsPdf: vi.fn(),
        getTrackingStatus: vi.fn(),
        getWzaDeliveryProposals: vi.fn(),
        cancelShipment: vi.fn(),
        downloadWzaProtocolPdf: vi.fn().mockResolvedValue({
          stream: (await import("node:stream")).Readable.from(
            Buffer.from("%PDF-1.4 protocol"),
          ),
          contentType: "application/pdf",
          contentLength: 17,
          filename: "protokol-nadania-wza.pdf",
        }),
        getWzaPickupProposals: vi.fn().mockResolvedValue({
          pickupTimes: [
            { date: "2026-12-07", minTime: "10:00", maxTime: "14:00" },
          ],
          address: pickupAddress,
          carrierId: "DPD",
        }),
        createWzaPickup: vi.fn().mockResolvedValue({
          commandId: "pickup-cmd-1",
          pickupId: "pickup-1",
          status: "SUCCESS",
          pickupTime: {
            date: "2026-12-07",
            minTime: "10:00",
            maxTime: "14:00",
          },
          address: pickupAddress,
        }),
      },
    });

    const protocolRes = await app.inject({
      method: "POST",
      url: "/api/v1/shipments/wza/protocol?disposition=inline",
      headers: { Authorization: `Bearer ${token}` },
      payload: { orderIds: [ORDER_ID] },
    });
    expect(protocolRes.statusCode).toBe(200);
    expect(protocolRes.headers["content-type"]).toBe("application/pdf");

    const proposalsRes = await app.inject({
      method: "POST",
      url: "/api/v1/shipments/wza/pickup-proposals",
      headers: { Authorization: `Bearer ${token}` },
      payload: { orderIds: [ORDER_ID] },
    });
    expect(proposalsRes.statusCode).toBe(200);
    expect(proposalsRes.json().pickupTimes[0].date).toBe("2026-12-07");

    const pickupRes = await app.inject({
      method: "POST",
      url: "/api/v1/shipments/wza/pickups",
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        orderIds: [ORDER_ID],
        address: pickupAddress,
        pickupTime: {
          date: "2026-12-07",
          minTime: "10:00",
          maxTime: "14:00",
        },
      },
    });
    expect(pickupRes.statusCode).toBe(200);
    expect(pickupRes.json().pickupId).toBe("pickup-1");

    await app.close();
  });

  it("rejects creating a second ACTIVE ALLEGRO_WZA for the same Allegro account with 409 Conflict", async () => {
    const db = createMockIntegrationsDb(
      {
        id: MARKETPLACE_ID,
        name: "Allegro Konto A",
        type: "MARKETPLACE",
        provider: "ALLEGRO",
        status: "ACTIVE",
      },
      {
        id: WZA_ID,
        name: "WzA Konto A (existing)",
      },
    );
    const service = createDrizzleIntegrationsService(db, () => VAULT);

    await expect(
      service.createIntegration(AUTH, {
        name: "WzA Konto A (duplicate)",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        parentIntegrationId: MARKETPLACE_ID,
        credentials: { mode: "LINKED_MARKETPLACE" },
        config: {},
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejects non-null parentIntegrationId on independent couriers such as INPOST", async () => {
    const db = createMockIntegrationsDb(null);
    const service = createDrizzleIntegrationsService(db, () => VAULT);

    await expect(
      service.createIntegration(AUTH, {
        name: "InPost Bound Attempt",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.INPOST,
        parentIntegrationId: MARKETPLACE_ID,
        credentials: { organizationId: "org-1", token: "tok-1" },
        config: {},
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("rejects reactivating an INACTIVE ALLEGRO_WZA when parent marketplace is INACTIVE or another active sibling exists", async () => {
    const makeUpdateDb = (
      parentRow: Record<string, unknown>,
      siblingRow: Record<string, unknown> | null,
    ) => {
      let step = 0;
      const tx = {
        select: vi.fn().mockImplementation(() => {
          step += 1;
          const rows =
            step === 1
              ? [
                  {
                    id: WZA_ID,
                    type: "COURIER",
                    provider: "ALLEGRO_WZA",
                    status: "INACTIVE",
                    parentIntegrationId: MARKETPLACE_ID,
                    config: { linkedMarketplaceIntegrationId: MARKETPLACE_ID },
                  },
                ]
              : step === 2
                ? [parentRow]
                : siblingRow
                  ? [siblingRow]
                  : [];
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockImplementation(() =>
                  Object.assign(Promise.resolve(rows), {
                    for: vi.fn().mockResolvedValue(rows),
                  }),
                ),
              }),
            }),
          };
        }),
      };
      return {
        transaction: vi.fn(
          async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx),
        ),
      } as unknown as DbClient;
    };

    const inactiveParentService = createDrizzleIntegrationsService(
      makeUpdateDb(
        {
          id: MARKETPLACE_ID,
          name: "Allegro Konto A",
          type: "MARKETPLACE",
          provider: "ALLEGRO",
          status: "INACTIVE",
        },
        null,
      ),
      () => VAULT,
    );

    await expect(
      inactiveParentService.updateIntegration(AUTH, WZA_ID, {
        status: "ACTIVE" as never,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    const siblingConflictService = createDrizzleIntegrationsService(
      makeUpdateDb(
        {
          id: MARKETPLACE_ID,
          name: "Allegro Konto A",
          type: "MARKETPLACE",
          provider: "ALLEGRO",
          status: "ACTIVE",
        },
        {
          id: "550e8400-e29b-41d4-a716-446655440031",
          name: "WzA Konto A #2",
        },
      ),
      () => VAULT,
    );

    await expect(
      siblingConflictService.updateIntegration(AUTH, WZA_ID, {
        status: "ACTIVE" as never,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("cascade-deactivates dependent bound couriers in the same transaction on marketplace deactivation and never auto-reactivates them", async () => {
    const OTHER_MARKETPLACE_ID = "550e8400-e29b-41d4-a716-446655440011";
    const OTHER_WZA_ID = "550e8400-e29b-41d4-a716-446655440031";
    const pgDialect = new PgDialect();
    const store = [
      {
        id: MARKETPLACE_ID,
        accountId: AUTH.accountId,
        name: "Allegro Konto A",
        type: "MARKETPLACE",
        status: "ACTIVE",
        provider: "ALLEGRO",
        parentIntegrationId: null as string | null,
      },
      {
        id: WZA_ID,
        accountId: AUTH.accountId,
        name: "WzA Konto A",
        type: "COURIER",
        status: "ACTIVE",
        provider: "ALLEGRO_WZA",
        parentIntegrationId: MARKETPLACE_ID,
      },
      {
        id: OTHER_WZA_ID,
        accountId: AUTH.accountId,
        name: "WzA Konto B",
        type: "COURIER",
        status: "ACTIVE",
        provider: "ALLEGRO_WZA",
        parentIntegrationId: OTHER_MARKETPLACE_ID,
      },
    ];

    const matchesFilter = (
      row: (typeof store)[number],
      whereClause: SQL | undefined,
    ): boolean => {
      if (!whereClause) {
        return true;
      }
      const query = pgDialect.sqlToQuery(whereClause);
      if (query.sql.includes('"parent_integration_id" =')) {
        if (!query.params.includes(row.parentIntegrationId)) {
          return false;
        }
      }
      if (query.sql.includes('"status" <>')) {
        if (row.status === "INACTIVE") {
          return false;
        }
      }
      if (query.sql.includes('"id" in')) {
        if (!query.params.includes(row.id)) {
          return false;
        }
      }
      if (query.sql.includes('"id" =')) {
        if (!query.params.includes(row.id)) {
          return false;
        }
      }
      return true;
    };

    const updateCalls: Array<{
      readonly values: Record<string, unknown>;
      readonly updatedIds: string[];
    }> = [];
    const auditEntries: Array<Record<string, unknown>> = [];
    let selectStep = 0;

    const tx = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation((whereClause?: SQL) => {
              const filtered = store.filter((row) =>
                matchesFilter(row, whereClause),
              );
              if (selectStep === 1) {
                return {
                  limit: vi.fn().mockResolvedValue(filtered.slice(0, 1)),
                };
              }
              return Promise.resolve(filtered);
            }),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((values: Record<string, unknown>) => ({
          where: vi.fn().mockImplementation((whereClause?: SQL) => {
            const matched = store.filter((row) =>
              matchesFilter(row, whereClause),
            );
            for (const row of matched) {
              if (typeof values["status"] === "string") {
                row.status = values["status"];
              }
            }
            const updatedIds = matched.map((row) => row.id);
            updateCalls.push({ values, updatedIds });
            return Object.assign(Promise.resolve([]), {
              returning: vi
                .fn()
                .mockResolvedValue(updatedIds.map((id) => ({ id }))),
            });
          }),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((val: Record<string, unknown>) => {
          if ("action" in val) {
            auditEntries.push(val);
          }
          return Promise.resolve([]);
        }),
      })),
    };

    const db = {
      transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
    } as unknown as DbClient;

    const service = createDrizzleIntegrationsService(db, () => VAULT);
    await service.deactivateIntegration(AUTH, MARKETPLACE_ID);

    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0]?.values.status).toBe("INACTIVE");
    expect(updateCalls[0]?.updatedIds).toEqual([MARKETPLACE_ID]);
    expect(updateCalls[1]?.values.status).toBe("INACTIVE");
    expect(updateCalls[1]?.updatedIds).toEqual([WZA_ID]);
    expect(store.find((r) => r.id === OTHER_WZA_ID)?.status).toBe("ACTIVE");
    expect(auditEntries.map((a) => a.action)).toEqual([
      "INTEGRATION_CASCADE_DEACTIVATED",
      "INTEGRATION_DEACTIVATED",
    ]);
    expect(auditEntries[0]?.resourceId).toBe(WZA_ID);

    // Reactivating parent marketplace must NOT reactivate dependent couriers
    const reactivateUpdates: Array<Record<string, unknown>> = [];
    let reactivateStep = 0;
    const reactivateTx = {
      select: vi.fn().mockImplementation(() => {
        reactivateStep += 1;
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(
                reactivateStep === 1
                  ? [
                      {
                        id: MARKETPLACE_ID,
                        type: "MARKETPLACE",
                        provider: "ALLEGRO",
                        status: "INACTIVE",
                        parentIntegrationId: null,
                        config: {},
                      },
                    ]
                  : [],
              ),
            }),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          reactivateUpdates.push(vals);
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: MARKETPLACE_ID,
                  accountId: AUTH.accountId,
                  parentIntegrationId: null,
                  name: "Allegro Konto A",
                  type: "MARKETPLACE",
                  provider: "ALLEGRO",
                  status: "ACTIVE",
                  config: {},
                  lastSyncAt: null,
                  createdAt: new Date("2026-12-06T00:00:00Z"),
                  updatedAt: new Date("2026-12-09T00:00:00Z"),
                },
              ]),
            }),
          };
        }),
      })),
      insert: vi
        .fn()
        .mockReturnValue({ values: vi.fn().mockResolvedValue([]) }),
    };

    const reactivateService = createDrizzleIntegrationsService(
      {
        transaction: vi.fn(
          async (cb: (client: typeof reactivateTx) => Promise<unknown>) =>
            cb(reactivateTx),
        ),
      } as unknown as DbClient,
      () => VAULT,
    );
    await reactivateService.updateIntegration(AUTH, MARKETPLACE_ID, {
      status: "ACTIVE" as never,
    });
    expect(reactivateUpdates).toHaveLength(1);
  });

  it("rejects getWzaDeliveryProposals with 422 on account mismatch and 404 when omitted with no matching WzA", async () => {
    const OTHER_MARKETPLACE_ID = "550e8400-e29b-41d4-a716-446655440011";
    let stepMismatch = 0;
    const mismatchDb = {
      select: vi.fn().mockImplementation(() => {
        stepMismatch += 1;
        const rows =
          stepMismatch === 1
            ? [
                {
                  id: ORDER_ID,
                  externalOrderId: "cf-1",
                  integrationId: MARKETPLACE_ID,
                },
              ]
            : stepMismatch === 2
              ? [
                  {
                    id: MARKETPLACE_ID,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                  },
                ]
              : [
                  {
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    type: "COURIER",
                    provider: "ALLEGRO_WZA",
                    status: "ACTIVE",
                    parentIntegrationId: OTHER_MARKETPLACE_ID,
                    config: {},
                  },
                ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
    } as unknown as DbClient;

    const mismatchService = createDrizzleShipmentsService(
      mismatchDb,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      mismatchService.getWzaDeliveryProposals(AUTH, ORDER_ID, WZA_ID),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    let stepMissing = 0;
    const missingDb = {
      select: vi.fn().mockImplementation(() => {
        stepMissing += 1;
        const rows =
          stepMissing === 1
            ? [
                {
                  id: ORDER_ID,
                  externalOrderId: "cf-1",
                  integrationId: MARKETPLACE_ID,
                },
              ]
            : stepMissing === 2
              ? [
                  {
                    id: MARKETPLACE_ID,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                  },
                ]
              : [];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
    } as unknown as DbClient;

    const missingService = createDrizzleShipmentsService(
      missingDb,
      () => VAULT,
      new InMemoryObjectStorage(),
    );

    await expect(
      missingService.getWzaDeliveryProposals(AUTH, ORDER_ID),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("maps postgres.js cause.constraint_name unique violation on integrations_active_parent_courier_uidx to ConflictError and propagates other errors", async () => {
    const makeDbWithInsertError = (err: unknown) => {
      let step = 0;
      const tx = {
        select: vi.fn().mockImplementation(() => {
          step += 1;
          const rows =
            step === 1
              ? [
                  {
                    id: MARKETPLACE_ID,
                    name: "Allegro Konto A",
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                  },
                ]
              : [];
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockImplementation(() =>
                  Object.assign(Promise.resolve(rows), {
                    for: vi.fn().mockResolvedValue(rows),
                  }),
                ),
              }),
            }),
          };
        }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockRejectedValue(err),
          }),
        }),
      };
      return {
        transaction: vi.fn(
          async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx),
        ),
      } as unknown as DbClient;
    };

    const pgCauseErr = Object.assign(new Error("Failed query"), {
      cause: {
        code: "23505",
        constraint_name: "integrations_active_parent_courier_uidx",
      },
    });
    const conflictService = createDrizzleIntegrationsService(
      makeDbWithInsertError(pgCauseErr),
      () => VAULT,
    );
    await expect(
      conflictService.createIntegration(AUTH, {
        name: "WzA Race",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        parentIntegrationId: MARKETPLACE_ID,
        credentials: { mode: "LINKED_MARKETPLACE" },
        config: {},
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const otherDbErr = Object.assign(new Error("Other DB failure"), {
      cause: { code: "23505", constraint_name: "some_other_uidx" },
    });
    const propagateService = createDrizzleIntegrationsService(
      makeDbWithInsertError(otherDbErr),
      () => VAULT,
    );
    await expect(
      propagateService.createIntegration(AUTH, {
        name: "WzA Other Err",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        parentIntegrationId: MARKETPLACE_ID,
        credentials: { mode: "LINKED_MARKETPLACE" },
        config: {},
      }),
    ).rejects.toThrow("Other DB failure");
  });

  it("syncs config.linkedMarketplaceIntegrationId on parent-only PATCH while rejecting explicit conflicting values", async () => {
    const OTHER_MARKETPLACE_ID = "550e8400-e29b-41d4-a716-446655440011";
    const updatedSets: Array<Record<string, unknown>> = [];
    let step = 0;

    const tx = {
      select: vi.fn().mockImplementation(() => {
        step += 1;
        const rows =
          step === 1
            ? [
                {
                  id: WZA_ID,
                  type: "COURIER",
                  provider: "ALLEGRO_WZA",
                  status: "INACTIVE",
                  parentIntegrationId: MARKETPLACE_ID,
                  config: { linkedMarketplaceIntegrationId: MARKETPLACE_ID },
                  updatedAt: new Date("2026-12-09T00:00:00Z"),
                },
              ]
            : [
                {
                  id: OTHER_MARKETPLACE_ID,
                  name: "Allegro Konto B",
                  type: "MARKETPLACE",
                  provider: "ALLEGRO",
                  status: "INACTIVE",
                },
              ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          updatedSets.push(vals);
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: WZA_ID,
                  accountId: AUTH.accountId,
                  parentIntegrationId: OTHER_MARKETPLACE_ID,
                  name: "WzA",
                  type: "COURIER",
                  provider: "ALLEGRO_WZA",
                  status: "INACTIVE",
                  config: vals["config"] ?? {},
                  lastSyncAt: null,
                  createdAt: new Date("2026-12-06T00:00:00Z"),
                  updatedAt: new Date("2026-12-09T01:00:00Z"),
                },
              ]),
            }),
          };
        }),
      })),
      insert: vi
        .fn()
        .mockReturnValue({ values: vi.fn().mockResolvedValue([]) }),
    };

    const service = createDrizzleIntegrationsService(
      {
        transaction: vi.fn(
          async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx),
        ),
      } as unknown as DbClient,
      () => VAULT,
    );

    const res = await service.updateIntegration(AUTH, WZA_ID, {
      parentIntegrationId: OTHER_MARKETPLACE_ID,
    });
    expect(res.parentIntegrationId).toBe(OTHER_MARKETPLACE_ID);
    expect(updatedSets[0]?.config).toEqual({
      linkedMarketplaceIntegrationId: OTHER_MARKETPLACE_ID,
    });

    step = 0;
    await expect(
      service.updateIntegration(AUTH, WZA_ID, {
        parentIntegrationId: OTHER_MARKETPLACE_ID,
        config: { linkedMarketplaceIntegrationId: MARKETPLACE_ID },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });

  it("cascade-deactivates dependent couriers when marketplace is PATCHed to INACTIVE", async () => {
    const updatedSets: Array<Record<string, unknown>> = [];
    const auditEntries: Array<Record<string, unknown>> = [];
    let selectStep = 0;

    const tx = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        if (selectStep === 1) {
          return {
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    id: MARKETPLACE_ID,
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "ACTIVE",
                    parentIntegrationId: null,
                    config: {},
                    updatedAt: new Date("2026-12-09T00:00:00Z"),
                  },
                ]),
              }),
            }),
          };
        }
        return {
          from: vi.fn().mockReturnValue({
            where: vi
              .fn()
              .mockResolvedValue([
                { id: WZA_ID, status: "ACTIVE", provider: "ALLEGRO_WZA" },
              ]),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          updatedSets.push(vals);
          return {
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue(
                updatedSets.length === 1
                  ? [
                      {
                        id: MARKETPLACE_ID,
                        accountId: AUTH.accountId,
                        parentIntegrationId: null,
                        name: "Allegro Konto A",
                        type: "MARKETPLACE",
                        provider: "ALLEGRO",
                        status: "INACTIVE",
                        config: {},
                        lastSyncAt: null,
                        createdAt: new Date("2026-12-06T00:00:00Z"),
                        updatedAt: new Date("2026-12-09T01:00:00Z"),
                      },
                    ]
                  : [{ id: WZA_ID }],
              ),
            }),
          };
        }),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((val: Record<string, unknown>) => {
          if ("action" in val) {
            auditEntries.push(val);
          }
          return Promise.resolve([]);
        }),
      })),
    };

    const service = createDrizzleIntegrationsService(
      {
        transaction: vi.fn(
          async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx),
        ),
      } as unknown as DbClient,
      () => VAULT,
    );

    await service.updateIntegration(AUTH, MARKETPLACE_ID, {
      status: "INACTIVE" as never,
    });
    expect(updatedSets).toHaveLength(2);
    expect(auditEntries.map((a) => a.action)).toEqual([
      "INTEGRATION_CASCADE_DEACTIVATED",
      "INTEGRATION_UPDATED",
    ]);
  });

  it("retries validation on concurrent status change during rebind and rejects activation against an inactive parent", async () => {
    const OTHER_MARKETPLACE_ID = "550e8400-e29b-41d4-a716-446655440011";
    let attempt1UpdateMissed = false;
    let selectStep = 0;

    const tx = {
      select: vi.fn().mockImplementation(() => {
        selectStep += 1;
        const rows =
          selectStep === 1
            ? [
                {
                  id: WZA_ID,
                  type: "COURIER",
                  provider: "ALLEGRO_WZA",
                  status: "INACTIVE",
                  parentIntegrationId: MARKETPLACE_ID,
                  config: { linkedMarketplaceIntegrationId: MARKETPLACE_ID },
                },
              ]
            : selectStep === 2
              ? [
                  {
                    id: OTHER_MARKETPLACE_ID,
                    name: "Allegro B",
                    type: "MARKETPLACE",
                    provider: "ALLEGRO",
                    status: "INACTIVE",
                  },
                ]
              : selectStep === 3
                ? [{ id: WZA_ID }]
                : selectStep === 4
                  ? [
                      {
                        id: WZA_ID,
                        type: "COURIER",
                        provider: "ALLEGRO_WZA",
                        status: "ACTIVE",
                        parentIntegrationId: MARKETPLACE_ID,
                        config: {
                          linkedMarketplaceIntegrationId: MARKETPLACE_ID,
                        },
                      },
                    ]
                  : [
                      {
                        id: OTHER_MARKETPLACE_ID,
                        name: "Allegro B",
                        type: "MARKETPLACE",
                        provider: "ALLEGRO",
                        status: "INACTIVE",
                      },
                    ];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockImplementation(() =>
                Object.assign(Promise.resolve(rows), {
                  for: vi.fn().mockResolvedValue(rows),
                }),
              ),
            }),
          }),
        };
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockImplementation(async () => {
              attempt1UpdateMissed = true;
              return [];
            }),
          }),
        }),
      })),
    };

    const service = createDrizzleIntegrationsService(
      {
        transaction: vi.fn(
          async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx),
        ),
      } as unknown as DbClient,
      () => VAULT,
    );

    await expect(
      service.updateIntegration(AUTH, WZA_ID, {
        parentIntegrationId: OTHER_MARKETPLACE_ID,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
    expect(attempt1UpdateMissed).toBe(true);
  });

  it("allows inactive WzA courier for batch protocol/pickup while keeping delivery proposals strict", async () => {
    const encryptedCreds = VAULT.encrypt({
      clientId: "cid",
      clientSecret: "csec",
      accessToken: "tok",
      refreshToken: "ref",
      expiresAt: Date.now() + 3600_000,
    });
    const inactiveWzaRow = {
      id: WZA_ID,
      accountId: AUTH.accountId,
      type: "COURIER",
      provider: "ALLEGRO_WZA",
      status: "INACTIVE",
      parentIntegrationId: MARKETPLACE_ID,
      config: {},
      encryptedCredentials: encryptedCreds,
    };
    const activeMarketplaceRow = {
      id: MARKETPLACE_ID,
      accountId: AUTH.accountId,
      type: "MARKETPLACE",
      provider: "ALLEGRO",
      status: "ACTIVE",
      config: { sandbox: true },
      encryptedCredentials: encryptedCreds,
    };

    const mockFetcher: typeof fetch = async () =>
      new Response(Buffer.from("%PDF-1.4 protocol"), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      });
    const registry = new IntegrationRegistry();
    registry.registerCourier(
      new AllegroWzaCourierAdapter({ fetcher: mockFetcher }),
    );

    let batchSelectStep = 0;
    const batchDb = {
      select: vi.fn().mockImplementation(() => {
        batchSelectStep += 1;
        const rows =
          batchSelectStep === 1
            ? [
                {
                  id: "ship-1",
                  accountId: AUTH.accountId,
                  orderId: ORDER_ID,
                  integrationId: WZA_ID,
                  externalShipmentId: "11111111-1111-4111-8111-111111111111",
                  metadata: { source: "ALLEGRO_WZA" },
                  cancelledAt: null,
                  createdAt: new Date("2026-12-09T00:00:00Z"),
                },
              ]
            : batchSelectStep === 2
              ? [inactiveWzaRow]
              : [activeMarketplaceRow];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockImplementation(() => {
              if (batchSelectStep === 1) {
                return { orderBy: vi.fn().mockResolvedValue(rows) };
              }
              return { limit: vi.fn().mockResolvedValue(rows) };
            }),
          }),
        };
      }),
    } as unknown as DbClient;

    const batchService = createDrizzleShipmentsService(
      batchDb,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );
    const protocol = await batchService.downloadWzaProtocolPdf(AUTH, [
      ORDER_ID,
    ]);
    expect(protocol.filename).toBe("protokol-nadania-wza.pdf");

    let proposalSelectStep = 0;
    const proposalDb = {
      select: vi.fn().mockImplementation(() => {
        proposalSelectStep += 1;
        const rows =
          proposalSelectStep === 1
            ? [
                {
                  id: ORDER_ID,
                  externalOrderId: "cf-1",
                  integrationId: MARKETPLACE_ID,
                },
              ]
            : proposalSelectStep === 2
              ? [activeMarketplaceRow]
              : [inactiveWzaRow];
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        };
      }),
    } as unknown as DbClient;
    const proposalService = createDrizzleShipmentsService(
      proposalDb,
      () => VAULT,
      new InMemoryObjectStorage(),
      registry,
    );
    await expect(
      proposalService.getWzaDeliveryProposals(AUTH, ORDER_ID, WZA_ID),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);
  });
});
