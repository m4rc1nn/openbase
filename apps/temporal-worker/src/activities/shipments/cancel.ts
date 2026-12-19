import { ApplicationFailure } from "@temporalio/activity";
import { CoreIntegrationProvider } from "@openbase/contracts";
import { AllegroWzaCourierAdapter } from "@openbase/integration-allegro";
import {
  and,
  eq,
  inArray,
  integrations,
  or,
  orders,
  shipmentCommands,
  shipments,
} from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import type { ActivityContext } from "../context";
import {
  resolveIntegrationRuntimeCredentials,
  withFreshIntegrationCredentials,
} from "../credentials";
import type { CancelCourierShipmentActivityInput } from "./types";

export async function cancelCourierShipment(
  context: ActivityContext,
  input: CancelCourierShipmentActivityInput,
): Promise<void> {
  const { db, vault, registry } = context;

  if (!db || !vault) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in cancelCourierShipment.",
      "ContextUnavailableError",
    );
  }

  // Never cancel pre-existing Allegro shipments detected by Priority 1.
  if (
    input.createdByOperation === false ||
    input.source === "ALLEGRO_EXISTING"
  ) {
    return;
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId));

  if (!order) {
    return;
  }

  if (input.source === "ALLEGRO_WZA") {
    const registeredWza = registry.getCourier(
      CoreIntegrationProvider.ALLEGRO_WZA,
    );
    const wzaAdapter =
      registeredWza instanceof AllegroWzaCourierAdapter
        ? registeredWza
        : new AllegroWzaCourierAdapter();

    let targetShipmentIds: string[] = [
      ...(input.createdShipmentIds ?? []),
    ].filter((id) => id.trim().length > 0);

    if (targetShipmentIds.length === 0 && input.dispatchIdempotencyKey) {
      const cmdRows = await db
        .select({ externalShipmentId: shipmentCommands.externalShipmentId })
        .from(shipmentCommands)
        .where(
          and(
            eq(shipmentCommands.accountId, order.accountId),
            eq(
              shipmentCommands.dispatchIdempotencyKey,
              input.dispatchIdempotencyKey,
            ),
            eq(shipmentCommands.status, "SUCCESS"),
          ),
        );
      targetShipmentIds = cmdRows
        .map((r) => r.externalShipmentId)
        .filter((id): id is string => Boolean(id && id.trim().length > 0));
    }

    if (targetShipmentIds.length === 0 && input.shipmentId) {
      targetShipmentIds = [input.shipmentId];
    }

    let creationTimeMarketplaceId: string | null = null;
    if (targetShipmentIds.length > 0 || input.dispatchIdempotencyKey) {
      const shipmentLookupWhere =
        targetShipmentIds.length > 0
          ? and(
              eq(shipments.accountId, order.accountId),
              inArray(shipments.externalShipmentId, targetShipmentIds),
            )
          : and(
              eq(shipments.accountId, order.accountId),
              eq(shipments.idempotencyKey, input.dispatchIdempotencyKey ?? ""),
            );

      const [storedShipment] = await db
        .select({ metadata: shipments.metadata })
        .from(shipments)
        .where(shipmentLookupWhere)
        .limit(1);

      if (storedShipment && isRecord(storedShipment.metadata)) {
        const metaMarketplaceId =
          storedShipment.metadata["linkedMarketplaceIntegrationId"];
        if (
          typeof metaMarketplaceId === "string" &&
          metaMarketplaceId.trim().length > 0
        ) {
          creationTimeMarketplaceId = metaMarketplaceId.trim();
        }
      }
    }

    const marketplaceIdForCompensation =
      creationTimeMarketplaceId ?? order.integrationId;

    const [linkedMarketplace] = marketplaceIdForCompensation
      ? await db
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.id, marketplaceIdForCompensation),
              eq(integrations.accountId, order.accountId),
              eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
            ),
          )
          .limit(1)
      : [];

    if (targetShipmentIds.length > 0 && !linkedMarketplace) {
      throw ApplicationFailure.nonRetryable(
        `Cannot cancel ALLEGRO_WZA shipment because creation-time marketplace '${marketplaceIdForCompensation}' could not be resolved.`,
        "CompensationMarketplaceNotFoundError",
      );
    }

    if (linkedMarketplace && targetShipmentIds.length > 0) {
      await withFreshIntegrationCredentials(
        db,
        vault,
        linkedMarketplace,
        async (freshAllegroCreds) => {
          for (const targetId of targetShipmentIds) {
            try {
              await wzaAdapter.cancelWzaShipment(freshAllegroCreds, targetId);
            } catch (error) {
              const message =
                error instanceof Error ? error.message : String(error);
              const isAlreadyCancelled =
                message.includes("404") ||
                message.toLowerCase().includes("not found") ||
                message.toLowerCase().includes("already cancelled");
              if (!isAlreadyCancelled) {
                throw error;
              }
            }
          }
        },
      );
    }

    const now = new Date();
    const commandMatchConditions = [
      ...(targetShipmentIds.length > 0
        ? [inArray(shipmentCommands.externalShipmentId, targetShipmentIds)]
        : []),
      ...(input.dispatchIdempotencyKey
        ? [
            eq(
              shipmentCommands.dispatchIdempotencyKey,
              input.dispatchIdempotencyKey,
            ),
          ]
        : []),
    ];

    if (commandMatchConditions.length > 0) {
      await db
        .update(shipmentCommands)
        .set({ status: "CANCELLED", updatedAt: now })
        .where(
          and(
            eq(shipmentCommands.accountId, order.accountId),
            commandMatchConditions.length === 1
              ? commandMatchConditions[0]
              : or(...commandMatchConditions),
          ),
        );
    }

    if (targetShipmentIds.length > 0) {
      await db
        .update(shipments)
        .set({
          status: "CANCELLED",
          cancelledAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(shipments.accountId, order.accountId),
            inArray(shipments.externalShipmentId, targetShipmentIds),
          ),
        );
    }
    return;
  }

  const fallbackProvider = (input.courierProvider || "INPOST").toUpperCase();
  const [courierIntegration] = await db
    .select()
    .from(integrations)
    .where(
      input.courierIntegrationId
        ? and(
            eq(integrations.id, input.courierIntegrationId),
            eq(integrations.accountId, order.accountId),
            eq(integrations.type, "COURIER"),
          )
        : and(
            eq(integrations.accountId, order.accountId),
            eq(integrations.provider, fallbackProvider),
            eq(integrations.type, "COURIER"),
          ),
    );

  if (!courierIntegration) {
    return;
  }

  const provider = (
    courierIntegration.provider || fallbackProvider
  ).toUpperCase();
  const decrypted = resolveIntegrationRuntimeCredentials(vault, {
    ...courierIntegration,
    provider,
  });

  const adapter = registry.getCourier(provider);
  if (!adapter) {
    return;
  }

  try {
    await adapter.cancelShipment(decrypted, input.shipmentId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isAlreadyCancelled =
      message.includes("404") ||
      message.toLowerCase().includes("not found") ||
      message.toLowerCase().includes("already cancelled");

    if (!isAlreadyCancelled) {
      throw error;
    }
  }

  const now = new Date();
  await db
    .update(shipments)
    .set({
      status: "CANCELLED",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.accountId, order.accountId),
        eq(shipments.externalShipmentId, input.shipmentId),
      ),
    );
}
