import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  integrations,
  orders,
  outboxEvents,
  shipmentCommands,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import {
  defaultRegistry,
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  getCourierProviderDescriptor,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  CourierBindingMode,
  LabelFormat,
  OrderStatus,
  normalizeDispatchPackages,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  type CancelShipmentResponse,
  type DispatchShipmentRequest,
  type DispatchShipmentResponse,
  type ShipmentDispatchStatusResponse,
  type ShipmentTrackingResponse,
  type WzaCreatePickupRequest,
  type WzaCreatePickupResponse,
  type WzaDeliveryProposalsResponse,
  type WzaPickupProposalsRequest,
  type WzaPickupProposalsResponse,
} from "@openbase/contracts";
import {
  getBatchShipmentLabelsStream,
  getShipmentLabelStream,
  type BatchShipmentLabelsStream,
  type ShipmentLabelStream,
} from "./shipments/label-stream";
import { getShipmentTrackingStatus } from "./shipments/tracking";
import { PAYMENT_STATUS_MAP } from "./orders/queries-and-mappers";
import { cancelOrderShipment } from "./shipments/cancel";
import {
  createWzaPickupOperation,
  downloadWzaProtocolPdfOperation,
  getWzaDeliveryProposalsOperation,
  getWzaPickupProposalsOperation,
} from "./shipments/wza-operations";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";

export type { BatchShipmentLabelsStream, ShipmentLabelStream };

export interface ShipmentsService {
  dispatchShipment(
    auth: AuthContext,
    input: DispatchShipmentRequest,
    idempotencyKey: string,
  ): Promise<DispatchShipmentResponse>;
  getDispatchStatus(
    auth: AuthContext,
    dispatchId: string,
  ): Promise<ShipmentDispatchStatusResponse>;
  getShipmentLabel(
    auth: AuthContext,
    orderId: string,
  ): Promise<ShipmentLabelStream>;
  getBatchShipmentLabelsPdf(
    auth: AuthContext,
    orderIds: readonly string[],
  ): Promise<BatchShipmentLabelsStream>;
  getTrackingStatus(
    auth: AuthContext,
    orderId: string,
  ): Promise<ShipmentTrackingResponse>;
  getWzaDeliveryProposals(
    auth: AuthContext,
    orderId: string,
    courierIntegrationId?: string,
  ): Promise<WzaDeliveryProposalsResponse>;
  cancelShipment(
    auth: AuthContext,
    orderId: string,
  ): Promise<CancelShipmentResponse>;
  downloadWzaProtocolPdf(
    auth: AuthContext,
    orderIds: readonly string[],
  ): Promise<ShipmentLabelStream>;
  getWzaPickupProposals(
    auth: AuthContext,
    input: WzaPickupProposalsRequest,
  ): Promise<WzaPickupProposalsResponse>;
  createWzaPickup(
    auth: AuthContext,
    input: WzaCreatePickupRequest,
  ): Promise<WzaCreatePickupResponse>;
}

const LABEL_FORMATS: ReadonlySet<unknown> = new Set(Object.values(LabelFormat));

function isLabelFormat(value: unknown): value is LabelFormat {
  return LABEL_FORMATS.has(value);
}

function hashDispatchRequest(input: DispatchShipmentRequest): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function createDrizzleShipmentsService(
  db: DbClient,
  getVault: () => CredentialVault,
  registry: IntegrationRegistry = defaultRegistry,
  options: {
    readonly temporalInspector?: TemporalWorkflowInspector;
    readonly allegroClientId?: string;
    readonly allegroClientSecret?: string;
  } = {},
): ShipmentsService {
  const sharedDeps = {
    db,
    getVault,
    registry,
    allegroClientId: options.allegroClientId,
    allegroClientSecret: options.allegroClientSecret,
  };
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
          const payload = existingOutbox.payload;
          if (
            !("requestHash" in payload) ||
            payload.requestHash !== requestHash
          ) {
            throw new ConflictError(
              `Idempotency-Key '${idempotencyKey}' was already used with a different payload.`,
            );
          }
          const existingCourierId =
            typeof payload.courierIntegrationId === "string"
              ? payload.courierIntegrationId
              : (input.courierIntegrationId ?? null);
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
            integrationId: orders.integrationId,
            status: orders.status,
            paymentStatus: orders.paymentStatus,
            totalGross: orders.totalGross,
            currency: orders.currency,
            metadata: orders.metadata,
          })
          .from(orders)
          .where(
            and(
              eq(orders.id, input.orderId),
              eq(orders.accountId, auth.accountId),
              isNull(orders.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!order) {
          throw new NotFoundError(`Order '${input.orderId}' was not found.`);
        }

        if (
          order.status === OrderStatus.CANCELLED ||
          order.status === OrderStatus.RETURNED ||
          order.status === OrderStatus.DISPATCHED ||
          order.status === OrderStatus.DELIVERED
        ) {
          throw new UnprocessableEntityError(
            `Cannot create a shipment label for order in status '${order.status}'.`,
          );
        }

        const marketplaceConflict = parseOrderMarketplaceConflict(
          order.metadata,
        );
        if (marketplaceConflict) {
          throw new ConflictError(
            "Order has a marketplace cancellation conflict. Review the cancellation before creating a shipment.",
          );
        }

        const [existingActiveShipment] = await tx
          .select({
            id: shipments.id,
            trackingNumber: shipments.trackingNumber,
          })
          .from(shipments)
          .where(
            and(
              eq(shipments.accountId, auth.accountId),
              eq(shipments.orderId, order.id),
              isNull(shipments.cancelledAt),
            ),
          )
          .limit(1);

        if (existingActiveShipment) {
          throw new ConflictError(
            `An active shipment (${existingActiveShipment.trackingNumber}) already exists for this order.`,
          );
        }

        const [inFlightOutbox] = await tx
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.accountId, auth.accountId),
              eq(outboxEvents.eventType, "fulfillOrderWorkflow"),
              eq(outboxEvents.aggregateId, order.id),
              inArray(outboxEvents.status, ["PENDING", "PROCESSING"]),
              ne(outboxEvents.deduplicationKey, dedupKey),
            ),
          )
          .limit(1);

        if (inFlightOutbox) {
          throw new ConflictError(
            "A shipment creation request is already in progress for this order.",
          );
        }

        let courier: {
          readonly id: string;
          readonly type: string;
          readonly provider: string;
          readonly status: string;
        } | null = null;

        if (input.courierIntegrationId) {
          const [foundCourier] = await tx
            .select({
              id: integrations.id,
              type: integrations.type,
              provider: integrations.provider,
              status: integrations.status,
              parentIntegrationId: integrations.parentIntegrationId,
              config: integrations.config,
            })
            .from(integrations)
            .where(
              and(
                eq(integrations.id, input.courierIntegrationId),
                eq(integrations.accountId, auth.accountId),
              ),
            )
            .limit(1);

          if (!foundCourier) {
            throw new NotFoundError(
              `Courier integration '${input.courierIntegrationId}' was not found.`,
            );
          }

          if (
            foundCourier.type !== "COURIER" ||
            foundCourier.status !== "ACTIVE"
          ) {
            throw new UnprocessableEntityError(
              `Integration '${input.courierIntegrationId}' is not an active courier integration.`,
            );
          }

          const descriptor = getCourierProviderDescriptor(
            foundCourier.provider,
          );
          if (descriptor.bindingMode === CourierBindingMode.MARKETPLACE_BOUND) {
            const [orderIntegration] = await tx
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

            const eligibility = evaluateCourierEligibilityForOrder({
              courier: foundCourier,
              orderIntegration,
              orderIntegrationId: order.integrationId,
            });
            if (!eligibility.eligible) {
              throw new UnprocessableEntityError(
                formatCourierIneligibilityMessage(eligibility.reason),
              );
            }
          }

          courier = foundCourier;
        } else {
          const [orderIntegration] = await tx
            .select({
              id: integrations.id,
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

          if (
            !orderIntegration ||
            orderIntegration.provider.toUpperCase() !== "ALLEGRO" ||
            orderIntegration.status !== "ACTIVE"
          ) {
            throw new UnprocessableEntityError(
              "Select an active courier integration to create a shipping label for this order.",
            );
          }
        }

        const normalizedPackages = normalizeDispatchPackages(input);
        const primaryPkg = normalizedPackages[0];
        if (!primaryPkg) {
          throw new UnprocessableEntityError(
            "At least one package specification is required.",
          );
        }

        const codResolution = resolveCodAmountDue(
          {
            paymentStatus: PAYMENT_STATUS_MAP[order.paymentStatus],
            totalGross: order.totalGross,
            currency: order.currency,
            metadata: order.metadata,
          },
          {
            supportedCurrencies: courier
              ? getCourierProviderDescriptor(courier.provider)
                  .supportedCodCurrencies
              : undefined,
          },
        );
        if (codResolution.status === "BLOCKED") {
          throw new UnprocessableEntityError(codResolution.reason);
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
              courierIntegrationId: courier?.id ?? null,
              args: [
                {
                  orderId: order.id,
                  ...(courier
                    ? {
                        courierIntegrationId: courier.id,
                        courierProvider: courier.provider,
                      }
                    : {}),
                  dimensions: {
                    weightKg: primaryPkg.weight,
                    widthMm: primaryPkg.width ?? 200,
                    heightMm: primaryPkg.height ?? 100,
                    lengthMm: primaryPkg.length ?? 300,
                  },
                  packages: normalizedPackages.map((pkg) => ({
                    type: pkg.type ?? "PACKAGE",
                    weightKg: pkg.weight,
                    widthMm: pkg.width ?? 200,
                    heightMm: pkg.height ?? 100,
                    lengthMm: pkg.length ?? 300,
                    ...(pkg.textOnLabel
                      ? { textOnLabel: pkg.textOnLabel }
                      : {}),
                  })),
                  ...(codResolution.status === "RESOLVED"
                    ? {
                        codAmount: codResolution.amount,
                        codCurrency: codResolution.currency,
                      }
                    : {}),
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
          courierIntegrationId: courier?.id ?? null,
          idempotencyKey,
          status: "PENDING",
        };
      });
    },

    async getDispatchStatus(
      auth: AuthContext,
      dispatchId: string,
    ): Promise<ShipmentDispatchStatusResponse> {
      const [event] = await db
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.id, dispatchId),
            eq(outboxEvents.accountId, auth.accountId),
            eq(outboxEvents.eventType, "fulfillOrderWorkflow"),
          ),
        )
        .limit(1);

      if (!event) {
        throw new NotFoundError(
          `Shipment dispatch '${dispatchId}' was not found.`,
        );
      }

      const [shipmentRow] = await db
        .select()
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, event.aggregateId),
            eq(shipments.accountId, auth.accountId),
            isNull(shipments.cancelledAt),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(1);

      let resolvedStatus = event.status;
      let resolvedLastError = event.lastError;

      if (
        event.status === "PROCESSED" &&
        !shipmentRow &&
        options.temporalInspector &&
        event.deduplicationKey
      ) {
        const temporalState = await options.temporalInspector.describeWorkflow(
          event.deduplicationKey,
          "Shipment dispatch workflow",
        );
        if (temporalState.kind === "FAILED") {
          const [failedCommand] = await db
            .select({
              errorMessage: shipmentCommands.errorMessage,
            })
            .from(shipmentCommands)
            .where(
              and(
                eq(shipmentCommands.accountId, auth.accountId),
                eq(shipmentCommands.orderId, event.aggregateId),
                eq(shipmentCommands.status, "ERROR"),
              ),
            )
            .orderBy(desc(shipmentCommands.updatedAt))
            .limit(1);

          resolvedStatus = "FAILED";
          resolvedLastError =
            failedCommand?.errorMessage?.trim() || temporalState.errorMessage;

          try {
            await db
              .update(outboxEvents)
              .set({
                status: "FAILED",
                lastError: resolvedLastError.slice(0, 500),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(outboxEvents.id, event.id),
                  eq(outboxEvents.status, "PROCESSED"),
                ),
              );
          } catch {
            // Best-effort outbox reconciliation persistence.
          }
        }
      }

      return {
        dispatchId: event.id,
        orderId: event.aggregateId,
        status: resolvedStatus,
        retryCount: event.retryCount,
        lastError: resolvedLastError,
        processedAt: event.processedAt ? event.processedAt.toISOString() : null,
        createdAt: event.createdAt.toISOString(),
        shipment: shipmentRow
          ? {
              id: shipmentRow.id,
              externalShipmentId: shipmentRow.externalShipmentId,
              carrier: shipmentRow.carrier,
              trackingNumber: shipmentRow.trackingNumber,
              trackingUrl: shipmentRow.trackingUrl,
              status: shipmentRow.status,
              labelFormat: isLabelFormat(shipmentRow.labelFormat)
                ? shipmentRow.labelFormat
                : null,
            }
          : null,
      };
    },

    async getShipmentLabel(
      auth: AuthContext,
      orderId: string,
    ): Promise<ShipmentLabelStream> {
      return getShipmentLabelStream({
        db,
        getVault,
        registry,
        auth,
        orderId,
        allegroOAuth: {
          allegroClientId: options.allegroClientId,
          allegroClientSecret: options.allegroClientSecret,
        },
      });
    },

    async getBatchShipmentLabelsPdf(
      auth: AuthContext,
      orderIds: readonly string[],
    ): Promise<BatchShipmentLabelsStream> {
      return getBatchShipmentLabelsStream({
        db,
        getVault,
        registry,
        auth,
        orderIds,
        allegroOAuth: {
          allegroClientId: options.allegroClientId,
          allegroClientSecret: options.allegroClientSecret,
        },
      });
    },

    async getTrackingStatus(
      auth: AuthContext,
      orderId: string,
    ): Promise<ShipmentTrackingResponse> {
      return getShipmentTrackingStatus(sharedDeps, auth, orderId);
    },

    async getWzaDeliveryProposals(
      auth: AuthContext,
      orderId: string,
      courierIntegrationId?: string,
    ): Promise<WzaDeliveryProposalsResponse> {
      return getWzaDeliveryProposalsOperation(
        sharedDeps,
        auth,
        orderId,
        courierIntegrationId,
      );
    },

    async cancelShipment(
      auth: AuthContext,
      orderId: string,
    ): Promise<CancelShipmentResponse> {
      return cancelOrderShipment(sharedDeps, auth, orderId);
    },

    async downloadWzaProtocolPdf(
      auth: AuthContext,
      orderIds: readonly string[],
    ): Promise<ShipmentLabelStream> {
      return downloadWzaProtocolPdfOperation(sharedDeps, auth, orderIds);
    },

    async getWzaPickupProposals(
      auth: AuthContext,
      input: WzaPickupProposalsRequest,
    ): Promise<WzaPickupProposalsResponse> {
      return getWzaPickupProposalsOperation(sharedDeps, auth, input);
    },

    async createWzaPickup(
      auth: AuthContext,
      input: WzaCreatePickupRequest,
    ): Promise<WzaCreatePickupResponse> {
      return createWzaPickupOperation(sharedDeps, auth, input);
    },
  };
}
