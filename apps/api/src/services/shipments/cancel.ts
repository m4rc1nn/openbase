import { and, desc, eq, isNull } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  orders,
  shipmentCommands,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import type { IntegrationRegistry } from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  IntegrationType,
  OrderStatus,
  parseShipmentMetadata,
  resolveIntegrationBaseUrl,
  type CancelShipmentResponse,
} from "@openbase/contracts";
import { AllegroAuthorizationError } from "@openbase/integration-allegro";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import type { AllegroOAuthClientConfig } from "./allegro-credentials";
import { resolveWzaContextByIntegrationId } from "./wza-context";

export interface CancelShipmentDeps extends AllegroOAuthClientConfig {
  readonly db: DbClient;
  readonly getVault: () => CredentialVault;
  readonly registry: IntegrationRegistry;
}

export async function cancelOrderShipment(
  deps: CancelShipmentDeps,
  auth: AuthContext,
  orderId: string,
): Promise<CancelShipmentResponse> {
  const { db, getVault, registry } = deps;
  const [order] = await db
    .select({
      id: orders.id,
      status: orders.status,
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

  if (
    order.status === OrderStatus.DISPATCHED ||
    order.status === OrderStatus.DELIVERED ||
    order.status === OrderStatus.RETURNED
  ) {
    throw new UnprocessableEntityError(
      `Cannot cancel shipment for an order in status '${order.status}'.`,
    );
  }

  const [shipmentRow] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.orderId, orderId),
        eq(shipments.accountId, auth.accountId),
        isNull(shipments.cancelledAt),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(1);

  if (!shipmentRow) {
    throw new NotFoundError(`No active shipment found for order '${orderId}'.`);
  }

  const parsedMeta = parseShipmentMetadata(shipmentRow.metadata);
  const source = parsedMeta.source;
  const targetShipmentIds =
    parsedMeta.createdShipmentIds.length > 0
      ? parsedMeta.createdShipmentIds
      : [shipmentRow.externalShipmentId];

  if (source === "ALLEGRO_WZA") {
    const {
      decryptedCredentials: decrypted,
      wzaAdapter,
      ownsAdapter,
    } = await resolveWzaContextByIntegrationId({
      db,
      getVault,
      registry,
      accountId: auth.accountId,
      integrationId: shipmentRow.integrationId,
      mode: "wza",
      allowInactiveCourier: true,
      allegroOAuth: {
        allegroClientId: deps.allegroClientId,
        allegroClientSecret: deps.allegroClientSecret,
      },
    });

    try {
      for (const targetId of targetShipmentIds) {
        try {
          await wzaAdapter.cancelWzaShipment(decrypted, targetId);
        } catch (err: unknown) {
          if (err instanceof AllegroAuthorizationError) {
            throw new UnprocessableEntityError(
              "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:write). Re-authorize Allegro.",
            );
          }
          const msg = err instanceof Error ? err.message : String(err);
          const alreadyCancelled =
            msg.includes("404") ||
            msg.toLowerCase().includes("not found") ||
            msg.toLowerCase().includes("already cancelled");
          if (!alreadyCancelled) {
            throw err;
          }
        }
      }
    } finally {
      if (ownsAdapter) {
        wzaAdapter.destroy();
      }
    }
  } else if (source !== "ALLEGRO_EXISTING") {
    const [courier] = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.id, shipmentRow.integrationId),
          eq(integrations.accountId, auth.accountId),
        ),
      )
      .limit(1);

    if (courier && courier.type === IntegrationType.COURIER) {
      const adapter = registry.getCourier(courier.provider.toUpperCase());
      if (!adapter) {
        throw new UnprocessableEntityError(
          `Automatic cancellation is not supported for courier '${courier.provider}'.`,
        );
      }
      const decrypted = getVault().decrypt(courier.encryptedCredentials);
      const resolvedBaseUrl = resolveIntegrationBaseUrl(
        courier.provider,
        decrypted,
        courier.config,
      );
      if (resolvedBaseUrl) {
        decrypted["baseUrl"] = resolvedBaseUrl;
      }
      try {
        await adapter.cancelShipment(decrypted, shipmentRow.externalShipmentId);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const alreadyCancelled =
          msg.includes("404") ||
          msg.toLowerCase().includes("not found") ||
          msg.toLowerCase().includes("already cancelled");
        if (!alreadyCancelled) {
          throw err;
        }
      }
    }
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(shipments)
      .set({
        status: "CANCELLED",
        cancelledAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(shipments.id, shipmentRow.id),
          eq(shipments.accountId, auth.accountId),
        ),
      );

    if (source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING") {
      await tx
        .update(shipmentCommands)
        .set({
          status: "CANCELLED",
          updatedAt: now,
        })
        .where(
          and(
            eq(shipmentCommands.accountId, auth.accountId),
            eq(shipmentCommands.orderId, orderId),
          ),
        );
    }

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "SHIPMENT_CANCELLED",
      resource: "order",
      resourceId: orderId,
      changes: {
        shipmentId: shipmentRow.id,
        externalShipmentIds: targetShipmentIds,
        source,
      },
    });
  });

  return {
    orderId,
    cancelledShipmentIds: [...targetShipmentIds],
    status: "CANCELLED",
  };
}
