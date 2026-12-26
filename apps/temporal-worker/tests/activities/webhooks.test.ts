import { describe, expect, it, vi } from "vitest";
import {
  CourierBindingMode,
  IntegrationType,
  LabelFormat,
} from "@openbase/contracts";
import {
  createHmacWebhookCapability,
  IntegrationRegistry,
  type IntegrationPlugin,
} from "@openbase/integrations-core";
import { CredentialVault } from "@openbase/security";
import type { ActivityContext } from "../../src/activities/context";
import { processWebhookEvent } from "../../src/activities/webhooks";

const SECRET_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const vault = new CredentialVault(SECRET_KEY);

function createTestRegistry(overrides?: {
  readonly fetchOrderById?: IntegrationPlugin["marketplaceExtras"] extends infer T
    ? T extends { fetchOrderById?: infer F }
      ? F
      : never
    : never;
  readonly getTrackingStatus?: IntegrationPlugin["courierAdapter"] extends infer T
    ? T extends { getTrackingStatus?: infer F }
      ? F
      : never
    : never;
}) {
  const registry = new IntegrationRegistry();
  registry.registerPlugin({
    manifest: {
      id: "TEST_MKT",
      displayName: "Test Marketplace",
      type: IntegrationType.MARKETPLACE,
      bindingMode: null,
      auth: { modes: ["manual"] },
      capabilities: { supportsWebhooks: true, supportsOrderSync: true },
      fields: [],
    },
    validateCredentials: () => ({ valid: true, value: {} }),
    webhooks: createHmacWebhookCapability({
      signatureHeaders: ["x-test-signature"],
      classifyWebhookEvent: ({ eventType, payload }) => {
        if (eventType === "ORDER_UPDATED") {
          return {
            kind: "SYNC_ORDER",
            ...(typeof payload.orderId === "string"
              ? { externalOrderId: payload.orderId }
              : {}),
          };
        }
        if (eventType === "OFFER_UPDATED") {
          return { kind: "SYNC_OFFER" };
        }
        if (eventType === "TRACKING_UPDATED") {
          return {
            kind: "UPDATE_TRACKING",
            trackingNumber:
              typeof payload.trackingNumber === "string"
                ? payload.trackingNumber
                : undefined,
          };
        }
        return { kind: "IGNORE", reason: "ignored" };
      },
    }),
    marketplaceExtras: {
      fetchOrderById: overrides?.fetchOrderById,
    },
    courierAdapter: overrides?.getTrackingStatus
      ? {
          id: "TEST_MKT",
          name: "Test",
          supportedFormats: [LabelFormat.PDF],
          validateCredentials: async () => true,
          searchPickupPoints: async () => [],
          createShipment: async () => ({
            shipmentId: "s1",
            trackingNumber: "TRK1",
            labelFormat: LabelFormat.PDF,
          }),
          cancelShipment: async () => undefined,
          getTrackingStatus: overrides.getTrackingStatus,
        }
      : undefined,
  });
  registry.registerPlugin({
    manifest: {
      id: "TEST_COURIER",
      displayName: "Test Courier",
      type: IntegrationType.COURIER,
      bindingMode: CourierBindingMode.INDEPENDENT,
      auth: { modes: ["manual"] },
      capabilities: { supportsWebhooks: true },
      fields: [],
    },
    validateCredentials: () => ({ valid: true, value: {} }),
    webhooks: createHmacWebhookCapability({
      signatureHeaders: ["x-test-signature"],
      classifyWebhookEvent: ({ payload }) => ({
        kind: "UPDATE_TRACKING",
        trackingNumber:
          typeof payload.trackingNumber === "string"
            ? payload.trackingNumber
            : undefined,
      }),
    }),
    courierAdapter: {
      id: "TEST_COURIER",
      name: "Test Courier",
      supportedFormats: [LabelFormat.PDF],
      validateCredentials: async () => true,
      searchPickupPoints: async () => [],
      createShipment: async () => ({
        shipmentId: "s1",
        trackingNumber: "TRK1",
        labelFormat: LabelFormat.PDF,
      }),
      cancelShipment: async () => undefined,
      getTrackingStatus:
        overrides?.getTrackingStatus ??
        (async (_creds: Record<string, unknown>, trackingNumber: string) => ({
          trackingNumber,
          status: "IN_TRANSIT",
          timestamp: new Date().toISOString(),
          isDelivered: false,
        })),
    },
  });
  return registry;
}

function makeSelectChain(rows: unknown[]) {
  const limitFn = vi.fn().mockResolvedValue(rows);
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        for: vi.fn().mockReturnValue({
          limit: limitFn,
        }),
        limit: limitFn,
        orderBy: vi.fn().mockReturnValue({
          limit: limitFn,
        }),
      }),
    }),
  };
}

describe("processWebhookEvent", () => {
  it("marks event IGNORED when plugin returns IGNORE or integration is inactive", async () => {
    const updateSet = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "ship-1" }]),
      }),
    });
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "evt-1",
              source: "TEST_MKT",
              integrationId: "int-1",
              eventType: "NOOP",
              payload: {},
              status: "PENDING",
              attempts: 0,
            },
          ]),
        )
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "int-1",
              accountId: "acc-1",
              provider: "TEST_MKT",
              status: "ACTIVE",
              encryptedCredentials: vault.encrypt({ accessToken: "tok" }),
              config: {},
            },
          ]),
        ),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    } as unknown as ActivityContext["db"];

    const registry = createTestRegistry();
    const res = await processWebhookEvent(
      { db, vault, registry },
      { webhookEventId: "evt-1" },
    );

    expect(res).toEqual({ ignored: true });
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ status: "IGNORED", attempts: 1 }),
    );
  });

  it("enqueues syncMarketplaceOffersWorkflow on SYNC_OFFER action", async () => {
    const outboxValues = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
    });
    const updateSet = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "ship-1" }]),
      }),
    });
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "evt-2",
              source: "TEST_MKT",
              integrationId: "int-1",
              eventType: "OFFER_UPDATED",
              payload: {},
              status: "PENDING",
              attempts: 0,
            },
          ]),
        )
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "int-1",
              accountId: "acc-1",
              provider: "TEST_MKT",
              status: "ACTIVE",
              encryptedCredentials: vault.encrypt({ accessToken: "tok" }),
              config: {},
            },
          ]),
        ),
      insert: vi.fn().mockReturnValue({ values: outboxValues }),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    } as unknown as ActivityContext["db"];

    const registry = createTestRegistry();
    const res = await processWebhookEvent(
      { db, vault, registry },
      { webhookEventId: "evt-2" },
    );

    expect(res).toEqual({ ignored: false });
    expect(outboxValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "syncMarketplaceOffersWorkflow",
        deduplicationKey: "webhook-sync-offers:evt-2",
      }),
    );
    expect(updateSet).toHaveBeenCalledWith({ attempts: 1 });
  });

  it("falls back to enqueueing syncOrdersWorkflow on SYNC_ORDER without externalOrderId", async () => {
    const insertValues = vi
      .fn()
      .mockImplementation((val: Record<string, unknown>) => {
        if ("triggerSource" in val) {
          return {
            returning: vi.fn().mockResolvedValue([{ id: "run-99" }]),
          };
        }
        return { onConflictDoNothing: vi.fn().mockResolvedValue(undefined) };
      });
    const updateSet = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "ship-1" }]),
      }),
    });
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "evt-3",
              source: "TEST_MKT",
              integrationId: "int-1",
              eventType: "ORDER_UPDATED",
              payload: {},
              status: "PENDING",
              attempts: 0,
            },
          ]),
        )
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "int-1",
              accountId: "acc-1",
              provider: "TEST_MKT",
              status: "ACTIVE",
              encryptedCredentials: vault.encrypt({ accessToken: "tok" }),
              config: {},
            },
          ]),
        ),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({ insert: vi.fn().mockReturnValue({ values: insertValues }) }),
      ),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    } as unknown as ActivityContext["db"];

    const registry = createTestRegistry();
    const res = await processWebhookEvent(
      { db, vault, registry },
      { webhookEventId: "evt-3" },
    );

    expect(res).toEqual({ ignored: false });
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "syncOrdersWorkflow",
        aggregateId: "run-99",
        deduplicationKey: "webhook-sync-orders:evt-3",
      }),
    );
  });

  it("fetches and persists tracking status on UPDATE_TRACKING action", async () => {
    const getTrackingStatus = vi.fn().mockResolvedValue({
      trackingNumber: "TRK-555",
      status: "IN_TRANSIT",
      timestamp: "2026-12-26T12:00:00.000Z",
      isDelivered: false,
    });
    const updateSet = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: "ship-1" }]),
      }),
    });
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "evt-4",
              source: "TEST_COURIER",
              integrationId: "int-c1",
              eventType: "TRACKING_UPDATED",
              payload: { trackingNumber: "TRK-555" },
              status: "PENDING",
              attempts: 0,
            },
          ]),
        )
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "int-c1",
              accountId: "acc-1",
              provider: "TEST_COURIER",
              status: "ACTIVE",
              encryptedCredentials: vault.encrypt({ token: "secret" }),
              config: {},
            },
          ]),
        )
        .mockReturnValueOnce(
          makeSelectChain([
            {
              id: "ship-1",
              orderId: "ord-1",
              status: "CREATED",
              trackingNumber: "TRK-555",
            },
          ]),
        ),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          select: vi.fn().mockReturnValue(makeSelectChain([])),
          update: vi.fn().mockReturnValue({ set: updateSet }),
          insert: vi.fn().mockReturnValue({
            values: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      ),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    } as unknown as ActivityContext["db"];

    const registry = createTestRegistry({ getTrackingStatus });
    const res = await processWebhookEvent(
      { db, vault, registry },
      { webhookEventId: "evt-4" },
    );

    expect(res).toEqual({ ignored: false });
    expect(getTrackingStatus).toHaveBeenCalledWith(
      expect.objectContaining({ token: "secret" }),
      "TRK-555",
    );
  });
});
