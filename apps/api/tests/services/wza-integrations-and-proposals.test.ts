import { describe, expect, it, vi } from "vitest";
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
import { UnprocessableEntityError } from "../../src/lib/errors/domain-errors";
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

function createMockIntegrationsDb(linkedRow: Record<string, unknown> | null) {
  const tx = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(linkedRow ? [linkedRow] : []),
        }),
      }),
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
                    id: WZA_ID,
                    accountId: AUTH.accountId,
                    provider: "ALLEGRO_WZA",
                    status: "ACTIVE",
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
});
