import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  orders,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import {
  IntegrationAuthorizationError,
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  type CourierProposalAndPickupCapability,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  isBoundCourierShipmentSource,
  parseShipmentMetadata,
  type Address,
  type CreatePickupRequest,
  type CreatePickupResponse,
  type DeliveryProposalsResponse,
  type PickupProposalsRequest,
  type PickupProposalsResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import type { ShipmentLabelStream } from "./label-stream";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface CourierOperationsDeps {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

async function resolveBoundCourierBatchContext(
  deps: CourierOperationsDeps,
  auth: AuthContext,
  orderIds: readonly string[],
): Promise<{
  readonly courierIntegrationId: string;
  readonly shipmentRows: readonly (typeof shipments.$inferSelect)[];
  readonly shipmentIds: readonly string[];
  readonly decryptedCredentials: Record<string, unknown>;
  readonly courierExtras: CourierProposalAndPickupCapability;
  readonly defaultPickupAddress?: Address;
  readonly senderAddress?: Address;
  readonly primaryCarrierId?: string;
}> {
  const { db, getVault, registry, env } = deps;
  const rows = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.accountId, auth.accountId),
        inArray(shipments.orderId, [...orderIds]),
        isNull(shipments.cancelledAt),
      ),
    )
    .orderBy(desc(shipments.createdAt));

  const latestByOrder = new Map<string, typeof shipments.$inferSelect>();
  for (const row of rows) {
    if (!latestByOrder.has(row.orderId)) {
      latestByOrder.set(row.orderId, row);
    }
  }

  const isAllegroNative = registry.getPlugin(
    CoreIntegrationProvider.ALLEGRO_WZA,
  )?.courierExtras?.isNativeShipmentId;
  const matchingRows = Array.from(latestByOrder.values()).filter((row) => {
    const parsedMeta = parseShipmentMetadata(row.metadata);
    return (
      isBoundCourierShipmentSource(parsedMeta.source) ||
      parsedMeta.source === "ERLI_EXISTING" ||
      (isAllegroNative ? isAllegroNative(row.externalShipmentId) : false)
    );
  });

  if (matchingRows.length === 0) {
    throw new NotFoundError(
      "No active courier-managed shipments were found for the selected orders.",
    );
  }

  const firstRow = matchingRows[0];
  if (!firstRow) {
    throw new NotFoundError(
      "No active courier-managed shipments were found for the selected orders.",
    );
  }

  const contextByKey = new Map<
    string,
    Awaited<ReturnType<typeof resolveWzaContextByIntegrationId>>
  >();
  let primaryCtx:
    | Awaited<ReturnType<typeof resolveWzaContextByIntegrationId>>
    | undefined;
  let primaryIntegrationId = firstRow.integrationId;

  for (const row of matchingRows) {
    const meta = row.metadata;
    const savedMarketplaceId =
      (meta.source === "ERLI_SHIPPING" || meta.source === "ERLI_EXISTING") &&
        meta.linkedMarketplaceIntegrationId?.trim()
        ? meta.linkedMarketplaceIntegrationId.trim()
        : undefined;
    const targetIntegrationId = savedMarketplaceId ?? row.integrationId;
    const mode = savedMarketplaceId ? "marketplace" : "auto";
    const key = `${mode}:${targetIntegrationId}`;

    let resolved = contextByKey.get(key);
    if (!resolved) {
      resolved = await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId: auth.accountId,
        integrationId: targetIntegrationId,
        mode,
        allowInactiveCourier: true,
        env,
      });
      contextByKey.set(key, resolved);
    }

    if (!primaryCtx) {
      primaryCtx = resolved;
      primaryIntegrationId = row.integrationId;
    } else if (
      resolved.linkedMarketplace.id !== primaryCtx.linkedMarketplace.id ||
      resolved.courierAdapter.id !== primaryCtx.courierAdapter.id
    ) {
      throw new UnprocessableEntityError(
        "Selected shipments belong to different courier integrations or marketplace accounts. Select orders from the same account.",
      );
    }
  }

  if (!primaryCtx) {
    throw new NotFoundError(
      "No active courier-managed shipments were found for the selected orders.",
    );
  }

  const {
    decryptedCredentials,
    courierExtras,
    defaultPickupAddress,
    senderAddress,
  } = primaryCtx;
  const integrationId = primaryIntegrationId;

  const isRowNativeId = courierExtras.isNativeShipmentId;
  const shipmentIdSet = new Set<string>();
  for (const row of matchingRows) {
    const createdIds = parseShipmentMetadata(
      row.metadata,
    ).createdShipmentIds.filter((id) =>
      isRowNativeId ? isRowNativeId(id) : true,
    );
    if (createdIds.length > 0) {
      for (const id of createdIds) {
        shipmentIdSet.add(id);
      }
    } else if (!isRowNativeId || isRowNativeId(row.externalShipmentId)) {
      shipmentIdSet.add(row.externalShipmentId);
    }
  }

  const shipmentIds = Array.from(shipmentIdSet);
  if (shipmentIds.length === 0) {
    throw new UnprocessableEntityError(
      "Selected orders do not have valid native courier shipment IDs.",
    );
  }

  const primaryCarrierId = firstRow.carrier || undefined;

  return {
    courierIntegrationId: integrationId,
    shipmentRows: matchingRows,
    shipmentIds,
    decryptedCredentials,
    courierExtras,
    defaultPickupAddress,
    senderAddress,
    primaryCarrierId,
  };
}

export async function getDeliveryProposalsOperation(
  deps: CourierOperationsDeps,
  auth: AuthContext,
  orderId: string,
  courierIntegrationId?: string,
): Promise<DeliveryProposalsResponse> {
  const { db, getVault, registry, env } = deps;
  const [order] = await db
    .select({
      id: orders.id,
      integrationId: orders.integrationId,
      externalOrderId: orders.externalOrderId,
    })
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.accountId, auth.accountId),
        isNull(orders.deletedAt),
      ),
    )
    .limit(1);

  if (!order) {
    throw new NotFoundError(`Order '${orderId}' was not found.`);
  }

  const [orderIntegration] = await db
    .select({
      id: integrations.id,
      type: integrations.type,
      provider: integrations.provider,
      status: integrations.status,
    })
    .from(integrations)
    .where(
      and(
        eq(integrations.id, order.integrationId),
        eq(integrations.accountId, auth.accountId),
      ),
    )
    .limit(1);

  const proposalProviders = registry
    .listPlugins(IntegrationType.COURIER)
    .filter((p) => p.manifest.capabilities.supportsDeliveryProposals === true)
    .map((p) => p.manifest.id);

  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(
      courierIntegrationId
        ? and(
          eq(integrations.id, courierIntegrationId),
          eq(integrations.accountId, auth.accountId),
          eq(integrations.type, IntegrationType.COURIER),
        )
        : and(
          eq(integrations.accountId, auth.accountId),
          eq(integrations.type, IntegrationType.COURIER),
          eq(integrations.status, IntegrationStatus.ACTIVE),
          eq(integrations.parentIntegrationId, order.integrationId),
          ...(proposalProviders.length > 0
            ? [inArray(integrations.provider, proposalProviders)]
            : []),
        ),
    )
    .limit(1);

  if (!courierIntegration) {
    throw new NotFoundError(
      courierIntegrationId
        ? `Courier integration '${courierIntegrationId}' was not found.`
        : "No active courier integration supporting delivery proposals is linked to this order's marketplace account.",
    );
  }

  const eligibility = evaluateCourierEligibilityForOrder({
    courier: courierIntegration,
    orderIntegration,
    orderIntegrationId: order.integrationId,
  });
  if (!eligibility.eligible) {
    throw new UnprocessableEntityError(
      formatCourierIneligibilityMessage(eligibility.reason),
    );
  }

  const {
    linkedMarketplace,
    decryptedCredentials: decrypted,
    courierExtras,
  } = await resolveWzaContextByIntegrationId({
    db,
    getVault,
    registry,
    accountId: auth.accountId,
    integrationId: courierIntegration.id,
    mode: "wza",
    expectedOrderIntegrationId: order.integrationId,
    preloadedIntegration: courierIntegration,
    env,
  });

  if (!courierExtras.getDeliveryProposals) {
    throw new UnprocessableEntityError(
      "Selected courier integration does not support delivery proposals.",
    );
  }

  let proposals;
  try {
    proposals = await courierExtras.getDeliveryProposals(decrypted, {
      externalOrderId: order.externalOrderId,
      config: courierIntegration.config,
    });
  } catch (err: unknown) {
    if (err instanceof IntegrationAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked marketplace integration lacks shipment read/write permissions. Re-authorize the integration.",
      );
    }
    throw err;
  }

  return {
    orderId: order.id,
    courierIntegrationId: courierIntegration.id,
    linkedMarketplaceIntegrationId: linkedMarketplace.id,
    supportsMultiPackage: proposals.supportsMultiPackage,
    suggestedInput: proposals.suggestedInput,
    deliveryOptions: proposals.deliveryOptions,
  };
}

export async function downloadProtocolPdfOperation(
  deps: CourierOperationsDeps,
  auth: AuthContext,
  orderIds: readonly string[],
): Promise<ShipmentLabelStream> {
  const ctx = await resolveBoundCourierBatchContext(deps, auth, orderIds);
  if (!ctx.courierExtras.downloadProtocolPdf) {
    throw new UnprocessableEntityError(
      "Selected courier integration does not support dispatch protocol PDFs.",
    );
  }
  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await ctx.courierExtras.downloadProtocolPdf(
      ctx.decryptedCredentials,
      ctx.shipmentIds,
    );
  } catch (err: unknown) {
    if (err instanceof IntegrationAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked marketplace integration lacks shipment permissions. Re-authorize the integration.",
      );
    }
    throw err;
  }

  return {
    stream: Readable.from(pdfBuffer),
    contentType: "application/pdf",
    contentLength: pdfBuffer.byteLength,
    filename: "protokol-nadania.pdf",
  };
}

export async function getPickupProposalsOperation(
  deps: CourierOperationsDeps,
  auth: AuthContext,
  input: PickupProposalsRequest,
): Promise<PickupProposalsResponse> {
  const ctx = await resolveBoundCourierBatchContext(deps, auth, input.orderIds);
  if (!ctx.courierExtras.getPickupProposals) {
    throw new UnprocessableEntityError(
      "Selected courier integration does not support courier pickup scheduling.",
    );
  }
  const address =
    input.address ?? ctx.defaultPickupAddress ?? ctx.senderAddress;
  if (!address) {
    throw new UnprocessableEntityError(
      "Pickup address is required. Configure defaultPickupAddress or senderAddress on the courier integration or provide address in request.",
    );
  }

  let proposals;
  try {
    proposals = await ctx.courierExtras.getPickupProposals(
      ctx.decryptedCredentials,
      {
        shipmentIds: ctx.shipmentIds,
        address,
        readyDate: input.readyDate,
      },
    );
  } catch (err: unknown) {
    if (err instanceof IntegrationAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked marketplace integration lacks shipment permissions. Re-authorize the integration.",
      );
    }
    throw err;
  }

  return {
    pickupTimes: proposals.pickupTimes,
    address,
    ...(ctx.primaryCarrierId ? { carrierId: ctx.primaryCarrierId } : {}),
  };
}

export async function createPickupOperation(
  deps: CourierOperationsDeps,
  auth: AuthContext,
  input: CreatePickupRequest,
): Promise<CreatePickupResponse> {
  const { db } = deps;
  const ctx = await resolveBoundCourierBatchContext(deps, auth, input.orderIds);
  if (!ctx.courierExtras.createPickup) {
    throw new UnprocessableEntityError(
      "Selected courier integration does not support courier pickup scheduling.",
    );
  }
  const address =
    input.address ?? ctx.defaultPickupAddress ?? ctx.senderAddress;
  if (!address) {
    throw new UnprocessableEntityError(
      "Pickup address is required. Configure defaultPickupAddress or senderAddress on the courier integration or provide address in request.",
    );
  }

  let cmdResult;
  try {
    cmdResult = await ctx.courierExtras.createPickup(ctx.decryptedCredentials, {
      shipmentIds: ctx.shipmentIds,
      address,
      pickupTime: input.pickupTime,
    });
  } catch (err: unknown) {
    if (err instanceof IntegrationAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked marketplace integration lacks shipment write permissions. Re-authorize the integration.",
      );
    }
    throw err;
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    for (const row of ctx.shipmentRows) {
      await tx
        .update(shipments)
        .set({
          metadata: {
            ...row.metadata,
            pickup: {
              commandId: cmdResult.commandId,
              pickupId: cmdResult.pickupId,
              status: cmdResult.status,
              pickupTime: input.pickupTime,
              address,
              requestedAt: now.toISOString(),
            },
          },
          updatedAt: now,
        })
        .where(
          and(
            eq(shipments.id, row.id),
            eq(shipments.accountId, auth.accountId),
          ),
        );
    }

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "COURIER_PICKUP_REQUESTED",
      resource: "shipment",
      resourceId: ctx.shipmentRows[0]?.id ?? ctx.courierIntegrationId,
      changes: {
        orderIds: [...input.orderIds],
        shipmentIds: ctx.shipmentIds,
        commandId: cmdResult.commandId,
        pickupId: cmdResult.pickupId,
        status: cmdResult.status,
        pickupTime: input.pickupTime,
      },
    });
  });

  return {
    commandId: cmdResult.commandId,
    pickupId: cmdResult.pickupId,
    status: cmdResult.status,
    pickupTime: input.pickupTime,
    address,
  };
}
