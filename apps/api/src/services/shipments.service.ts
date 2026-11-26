import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import {
  integrations,
  orders,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import {
  defaultRegistry,
  isRecord,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import type {
  DispatchShipmentRequest,
  DispatchShipmentResponse,
  ShipmentTrackingResponse,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

export interface ShipmentsService {
  dispatchShipment(
    auth: AuthContext,
    input: DispatchShipmentRequest,
    idempotencyKey: string,
  ): Promise<DispatchShipmentResponse>;
  getTrackingStatus(
    auth: AuthContext,
    orderId: string,
  ): Promise<ShipmentTrackingResponse>;
}

function hashDispatchRequest(input: DispatchShipmentRequest): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function extractActiveShipment(metadata: Record<string, unknown>):
  | {
      shipmentId: string;
      trackingNumber: string;
      carrier: string;
    }
  | undefined {
  const active = metadata.activeShipment;
  if (!isRecord(active)) {
    return undefined;
  }
  if (
    typeof active.shipmentId !== "string" ||
    typeof active.trackingNumber !== "string" ||
    typeof active.carrier !== "string"
  ) {
    return undefined;
  }
  return {
    shipmentId: active.shipmentId,
    trackingNumber: active.trackingNumber,
    carrier: active.carrier,
  };
}

export function createDrizzleShipmentsService(
  db: DbClient,
  getVault: () => CredentialVault,
  registry: IntegrationRegistry = defaultRegistry,
): ShipmentsService {
  return {
    async dispatchShipment(
      auth: AuthContext,
      input: DispatchShipmentRequest,
      idempotencyKey: string,
    ): Promise<DispatchShipmentResponse> {
      const dedupKey = `shipment-dispatch:${auth.accountId}:${idempotencyKey}`;
      const requestHash = hashDispatchRequest(input);

      return db.transaction(async (tx) => {
        const [existingOutbox] = await tx
          .select({
            id: outboxEvents.id,
            aggregateId: outboxEvents.aggregateId,
            payload: outboxEvents.payload,
          })
          .from(outboxEvents)
          .where(eq(outboxEvents.deduplicationKey, dedupKey))
          .limit(1);

        if (existingOutbox) {
          if (existingOutbox.payload.requestHash !== requestHash) {
            throw new ConflictError(
              `Idempotency-Key '${idempotencyKey}' was already used with a different payload.`,
            );
          }
          const existingCourierId =
            typeof existingOutbox.payload.courierIntegrationId === "string"
              ? existingOutbox.payload.courierIntegrationId
              : input.courierIntegrationId;
          return {
            dispatchId: existingOutbox.id,
            orderId: existingOutbox.aggregateId,
            courierIntegrationId: existingCourierId,
            idempotencyKey,
            status: "PENDING",
          };
        }

        const [order] = await tx
          .select({
            id: orders.id,
            status: orders.status,
          })
          .from(orders)
          .where(
            and(
              eq(orders.id, input.orderId),
              eq(orders.accountId, auth.accountId),
              isNull(orders.deletedAt),
            ),
          )
          .limit(1);

        if (!order) {
          throw new NotFoundError(`Order '${input.orderId}' was not found.`);
        }

        if (order.status === "CANCELLED" || order.status === "RETURNED") {
          throw new UnprocessableEntityError(
            `Cannot dispatch shipment for order in terminal status '${order.status}'.`,
          );
        }

        const [courier] = await tx
          .select({
            id: integrations.id,
            type: integrations.type,
            provider: integrations.provider,
            status: integrations.status,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, input.courierIntegrationId),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .limit(1);

        if (!courier) {
          throw new NotFoundError(
            `Courier integration '${input.courierIntegrationId}' was not found.`,
          );
        }

        if (courier.type !== "COURIER" || courier.status !== "ACTIVE") {
          throw new UnprocessableEntityError(
            `Integration '${input.courierIntegrationId}' is not an active courier integration.`,
          );
        }

        const [inserted] = await tx
          .insert(outboxEvents)
          .values({
            accountId: auth.accountId,
            eventType: "fulfillOrderWorkflow",
            aggregateType: "order",
            aggregateId: order.id,
            deduplicationKey: dedupKey,
            payload: {
              workflowType: "fulfillOrderWorkflow",
              requestHash,
              courierIntegrationId: courier.id,
              args: [
                {
                  orderId: order.id,
                  courierProvider: courier.provider,
                  dimensions: {
                    weightKg: input.package.weight,
                    widthMm: input.package.width ?? 200,
                    heightMm: input.package.height ?? 100,
                    lengthMm: input.package.length ?? 300,
                  },
                },
              ],
            },
          })
          .returning({
            id: outboxEvents.id,
          });

        if (!inserted) {
          throw new Error("Failed to enqueue shipment dispatch outbox event.");
        }

        return {
          dispatchId: inserted.id,
          orderId: order.id,
          courierIntegrationId: courier.id,
          idempotencyKey,
          status: "PENDING",
        };
      });
    },

    async getTrackingStatus(
      auth: AuthContext,
      orderId: string,
    ): Promise<ShipmentTrackingResponse> {
      const [order] = await db
        .select({
          id: orders.id,
          accountId: orders.accountId,
          metadata: orders.metadata,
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

      const activeShipment = extractActiveShipment(order.metadata);
      if (!activeShipment) {
        throw new NotFoundError(
          `No active shipment found for order '${orderId}'.`,
        );
      }

      const [courier] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.accountId, auth.accountId),
            eq(integrations.provider, activeShipment.carrier),
            eq(integrations.status, "ACTIVE"),
          ),
        )
        .limit(1);

      if (!courier) {
        throw new NotFoundError(
          `Active courier integration '${activeShipment.carrier}' was not found.`,
        );
      }

      const adapter = registry.getCourier(activeShipment.carrier);
      if (!adapter) {
        throw new UnprocessableEntityError(
          `Courier adapter '${activeShipment.carrier}' is not registered.`,
        );
      }

      const decrypted = getVault().decrypt(courier.encryptedCredentials);
      const tracking = await adapter.getTrackingStatus(
        decrypted,
        activeShipment.trackingNumber,
      );

      return {
        orderId: order.id,
        shipmentId: activeShipment.shipmentId,
        carrier: activeShipment.carrier,
        tracking,
      };
    },
  };
}
