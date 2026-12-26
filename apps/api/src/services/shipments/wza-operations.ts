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
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  isRecord,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  parseShipmentMetadata,
  type Address,
  type WzaCreatePickupRequest,
  type WzaCreatePickupResponse,
  type WzaDeliveryProposalsResponse,
  type WzaPickupProposalsRequest,
  type WzaPickupProposalsResponse,
} from "@openbase/contracts";
import {
  AllegroAuthorizationError,
  type AllegroWzaCourierAdapter,
  isAllegroWzaShipmentUuid,
} from "@openbase/integration-allegro";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import type { AllegroOAuthClientConfig } from "./allegro-credentials";
import type { ShipmentLabelStream } from "./label-stream";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface WzaOperationsDeps extends AllegroOAuthClientConfig {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
}

async function resolveWzaBatchContext(
  deps: WzaOperationsDeps,
  auth: AuthContext,
  orderIds: readonly string[],
): Promise<{
  readonly wzaIntegrationId: string;
  readonly shipmentRows: readonly (typeof shipments.$inferSelect)[];
  readonly shipmentIds: readonly string[];
  readonly decryptedCredentials: Record<string, unknown>;
  readonly wzaAdapter: AllegroWzaCourierAdapter;
  readonly ownsAdapter: boolean;
  readonly defaultPickupAddress?: Address;
  readonly senderAddress?: Address;
  readonly primaryCarrierId?: string;
}> {
  const { db, getVault, registry, allegroClientId, allegroClientSecret } = deps;
  const allegroOAuth = { allegroClientId, allegroClientSecret };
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

  const wzaRows = Array.from(latestByOrder.values()).filter((row) => {
    const parsedMeta = parseShipmentMetadata(row.metadata);
    return (
      parsedMeta.source === "ALLEGRO_WZA" ||
      isAllegroWzaShipmentUuid(row.externalShipmentId)
    );
  });

  if (wzaRows.length === 0) {
    throw new NotFoundError(
      "No active Wysylam z Allegro shipments were found for the selected orders.",
    );
  }

  const integrationIds = new Set(wzaRows.map((r) => r.integrationId));
  if (integrationIds.size > 1) {
    throw new UnprocessableEntityError(
      "Selected shipments belong to different Allegro integrations. Select orders from the same integration.",
    );
  }

  const firstRow = wzaRows[0];
  if (!firstRow) {
    throw new NotFoundError(
      "No active Wysylam z Allegro shipments were found for the selected orders.",
    );
  }
  const integrationId = firstRow.integrationId;
  const {
    decryptedCredentials,
    wzaAdapter,
    ownsAdapter,
    defaultPickupAddress,
    senderAddress,
  } = await resolveWzaContextByIntegrationId({
    db,
    getVault,
    registry,
    accountId: auth.accountId,
    integrationId,
    mode: "auto",
    allowInactiveCourier: true,
    allegroOAuth,
  });

  const shipmentIdSet = new Set<string>();
  for (const row of wzaRows) {
    const createdIds = parseShipmentMetadata(
      row.metadata,
    ).createdShipmentIds.filter((id) => isAllegroWzaShipmentUuid(id));
    if (createdIds.length > 0) {
      for (const id of createdIds) {
        shipmentIdSet.add(id);
      }
    } else if (isAllegroWzaShipmentUuid(row.externalShipmentId)) {
      shipmentIdSet.add(row.externalShipmentId);
    }
  }

  const shipmentIds = Array.from(shipmentIdSet);
  if (shipmentIds.length === 0) {
    throw new NotFoundError(
      "No valid Wysylam z Allegro shipment UUIDs were found for the selected orders.",
    );
  }

  return {
    wzaIntegrationId: integrationId,
    shipmentRows: wzaRows,
    shipmentIds,
    decryptedCredentials,
    wzaAdapter,
    ownsAdapter,
    defaultPickupAddress,
    senderAddress,
    primaryCarrierId: wzaRows[0]?.carrier,
  };
}

export async function getWzaDeliveryProposalsOperation(
  deps: WzaOperationsDeps,
  auth: AuthContext,
  orderId: string,
  courierIntegrationId?: string,
): Promise<WzaDeliveryProposalsResponse> {
  const { db, getVault, registry } = deps;
  const [order] = await db
    .select({
      id: orders.id,
      externalOrderId: orders.externalOrderId,
      integrationId: orders.integrationId,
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

  const [wzaIntegration] = await db
    .select()
    .from(integrations)
    .where(
      courierIntegrationId
        ? and(
            eq(integrations.id, courierIntegrationId),
            eq(integrations.accountId, auth.accountId),
            eq(integrations.provider, CoreIntegrationProvider.ALLEGRO_WZA),
          )
        : and(
            eq(integrations.accountId, auth.accountId),
            eq(integrations.type, IntegrationType.COURIER),
            eq(integrations.provider, CoreIntegrationProvider.ALLEGRO_WZA),
            eq(integrations.status, IntegrationStatus.ACTIVE),
            eq(integrations.parentIntegrationId, order.integrationId),
          ),
    )
    .limit(1);

  if (!wzaIntegration) {
    throw new NotFoundError(
      courierIntegrationId
        ? `ALLEGRO_WZA courier integration '${courierIntegrationId}' was not found.`
        : "No active ALLEGRO_WZA courier integration is linked to this order's Allegro account.",
    );
  }

  const eligibility = evaluateCourierEligibilityForOrder({
    courier: wzaIntegration,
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
    wzaAdapter,
    ownsAdapter,
  } = await resolveWzaContextByIntegrationId({
    db,
    getVault,
    registry,
    accountId: auth.accountId,
    integrationId: wzaIntegration.id,
    mode: "wza",
    expectedOrderIntegrationId: order.integrationId,
    preloadedIntegration: wzaIntegration,
    allegroOAuth: {
      allegroClientId: deps.allegroClientId,
      allegroClientSecret: deps.allegroClientSecret,
    },
  });

  let rawProposals;
  try {
    rawProposals = await wzaAdapter.getDeliveryProposals(
      decrypted,
      order.externalOrderId,
    );
  } catch (err: unknown) {
    if (err instanceof AllegroAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:read / write). Re-authorize Allegro.",
      );
    }
    throw err;
  } finally {
    if (ownsAdapter) {
      wzaAdapter.destroy();
    }
  }

  const deliveryOptions = (rawProposals.deliveryOptions ?? []).map((opt) => ({
    deliveryMethodId: opt.deliveryMethodId ?? opt.id?.deliveryMethodId ?? null,
    credentialsId: opt.credentialsId ?? opt.id?.credentialsId ?? null,
    name: opt.name ?? null,
    carrierId: opt.carrierId ?? null,
    owner: opt.owner ?? null,
    packageTypes: opt.packageTypes ?? [],
    additionalServices: (opt.additionalServices ?? []).map((svc) => ({
      id: svc.id,
      name: svc.name ?? null,
      description: svc.description ?? null,
    })),
    additionalProperties: (opt.additionalProperties ?? []).map((prop) => ({
      id: prop.id,
      name: prop.name ?? null,
      description: prop.description ?? null,
      required: prop.required ?? false,
      options: prop.options ?? [],
    })),
    cashOnDeliveryLimit: opt.cashOnDelivery?.limit
      ? {
          amount: String(opt.cashOnDelivery.limit.amount ?? ""),
          currency: String(opt.cashOnDelivery.limit.currency ?? "PLN"),
        }
      : null,
    forceRequireIban: opt.cashOnDelivery?.forceRequireIban ?? false,
    insuranceLimit: opt.insurance?.limit
      ? {
          amount: String(opt.insurance.limit.amount ?? ""),
          currency: String(opt.insurance.limit.currency ?? "PLN"),
        }
      : null,
  }));

  const suggested = rawProposals.suggestedInput;
  const suggestedMethodId = suggested?.deliveryMethodId ?? null;
  const matchedOption = suggestedMethodId
    ? deliveryOptions.find((o) => o.deliveryMethodId === suggestedMethodId)
    : deliveryOptions[0];

  return {
    orderId: order.id,
    wzaIntegrationId: wzaIntegration.id,
    linkedMarketplaceIntegrationId: linkedMarketplace.id,
    supportsMultiPackage: matchedOption?.carrierId?.toUpperCase() === "DPD",
    suggestedInput: {
      deliveryMethodId: suggestedMethodId,
      credentialsId: suggested?.credentialsId ?? null,
      cashOnDelivery: suggested?.cashOnDelivery
        ? {
            amount: String(suggested.cashOnDelivery.amount ?? ""),
            currency: String(suggested.cashOnDelivery.currency ?? "PLN"),
          }
        : null,
      insurance: suggested?.insurance
        ? {
            amount: String(suggested.insurance.amount ?? ""),
            currency: String(suggested.insurance.currency ?? "PLN"),
          }
        : null,
      additionalServices: suggested?.additionalServices ?? [],
      additionalProperties: suggested?.additionalProperties ?? {},
    },
    deliveryOptions,
  };
}

export async function downloadWzaProtocolPdfOperation(
  deps: WzaOperationsDeps,
  auth: AuthContext,
  orderIds: readonly string[],
): Promise<ShipmentLabelStream> {
  const ctx = await resolveWzaBatchContext(deps, auth, orderIds);
  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await ctx.wzaAdapter.downloadProtocolPdf(
      ctx.decryptedCredentials,
      ctx.shipmentIds,
    );
  } catch (err: unknown) {
    if (err instanceof AllegroAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:read / write). Re-authorize Allegro.",
      );
    }
    throw err;
  } finally {
    if (ctx.ownsAdapter) {
      ctx.wzaAdapter.destroy();
    }
  }

  return {
    stream: Readable.from(pdfBuffer),
    contentType: "application/pdf",
    contentLength: pdfBuffer.byteLength,
    filename: "protokol-nadania-wza.pdf",
  };
}

export async function getWzaPickupProposalsOperation(
  deps: WzaOperationsDeps,
  auth: AuthContext,
  input: WzaPickupProposalsRequest,
): Promise<WzaPickupProposalsResponse> {
  let ctx;
  try {
    ctx = await resolveWzaBatchContext(deps, auth, input.orderIds);
    const address =
      input.address ?? ctx.defaultPickupAddress ?? ctx.senderAddress;
    if (!address) {
      throw new UnprocessableEntityError(
        "Pickup address is required. Configure defaultPickupAddress or senderAddress on ALLEGRO_WZA or provide address in request.",
      );
    }

    let proposals;
    try {
      proposals = await ctx.wzaAdapter.getPickupProposals(
        ctx.decryptedCredentials,
        {
          shipmentIds: ctx.shipmentIds,
          address,
          readyDate: input.readyDate,
        },
      );
    } catch (err: unknown) {
      if (err instanceof AllegroAuthorizationError) {
        throw new UnprocessableEntityError(
          "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:read / write). Re-authorize Allegro.",
        );
      }
      throw err;
    }

    return {
      pickupTimes: (proposals.pickupTimes ?? []).map((pt) => ({
        date: pt.date,
        ...(pt.minTime ? { minTime: pt.minTime } : {}),
        ...(pt.maxTime ? { maxTime: pt.maxTime } : {}),
      })),
      address,
      ...(ctx.primaryCarrierId ? { carrierId: ctx.primaryCarrierId } : {}),
    };
  } finally {
    if (ctx?.ownsAdapter) {
      ctx.wzaAdapter.destroy();
    }
  }
}

export async function createWzaPickupOperation(
  deps: WzaOperationsDeps,
  auth: AuthContext,
  input: WzaCreatePickupRequest,
): Promise<WzaCreatePickupResponse> {
  const { db } = deps;
  const ctx = await resolveWzaBatchContext(deps, auth, input.orderIds);
  const address =
    input.address ?? ctx.defaultPickupAddress ?? ctx.senderAddress;
  if (!address) {
    throw new UnprocessableEntityError(
      "Pickup address is required. Configure defaultPickupAddress or senderAddress on ALLEGRO_WZA or provide address in request.",
    );
  }

  let cmdResult;
  try {
    cmdResult = await ctx.wzaAdapter.createPickup(ctx.decryptedCredentials, {
      shipmentIds: ctx.shipmentIds,
      address,
      pickupTime: input.pickupTime,
    });
  } catch (err: unknown) {
    if (err instanceof AllegroAuthorizationError) {
      throw new UnprocessableEntityError(
        "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:write). Re-authorize Allegro.",
      );
    }
    throw err;
  } finally {
    if (ctx.ownsAdapter) {
      ctx.wzaAdapter.destroy();
    }
  }

  const pickupId = cmdResult.pickupId ?? null;
  const status = cmdResult.status ?? "IN_PROGRESS";
  const now = new Date();

  await db.transaction(async (tx) => {
    for (const row of ctx.shipmentRows) {
      const prevMeta = isRecord(row.metadata) ? row.metadata : {};
      await tx
        .update(shipments)
        .set({
          metadata: {
            ...prevMeta,
            pickup: {
              commandId: cmdResult.commandId,
              pickupId,
              status,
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
      action: "WZA_PICKUP_REQUESTED",
      resource: "shipment",
      resourceId: ctx.shipmentRows[0]?.id ?? ctx.wzaIntegrationId,
      changes: {
        orderIds: [...input.orderIds],
        shipmentIds: ctx.shipmentIds,
        commandId: cmdResult.commandId,
        pickupId,
        status,
        pickupTime: input.pickupTime,
      },
    });
  });

  return {
    commandId: cmdResult.commandId,
    pickupId,
    status,
    pickupTime: input.pickupTime,
    address,
  };
}
