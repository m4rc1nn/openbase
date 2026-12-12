import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import {
  auditLogs,
  integrations,
  orders,
  outboxEvents,
  persistShipmentTrackingProgress,
  shipmentCommands,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import { sanitizeExtension, type ObjectStorage } from "@openbase/storage";
import {
  defaultRegistry,
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  getCourierProviderDescriptor,
  isRecord,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationStatus,
  IntegrationType,
  LabelFormat,
  OrderStatus,
  normalizeDispatchPackages,
  parseOrderMarketplaceConflict,
  parseShipmentMetadata,
  resolveCodAmountDue,
  resolveIntegrationBaseUrl,
  type Address,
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
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  type AllegroWzaCourierAdapter,
  extractAllegroPackageWaybills,
  isAllegroWzaShipmentUuid,
} from "@openbase/integration-allegro";
import { resolveWzaContextByIntegrationId } from "./shipments/wza-context";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";

export interface ShipmentLabelStream {
  stream: Readable;
  contentType: string;
  contentLength?: number;
  filename: string;
}

export interface BatchShipmentLabelsStream extends ShipmentLabelStream {
  mergedCount: number;
  skippedCount: number;
}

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

function toAsciiSlug(value: string, maxLength: number): string {
  const normalized = value
    .replace(/Ł/g, "L")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength);
  return normalized.length > 0 ? normalized : "zamowienie";
}

function buildHumanLabelFilename(
  externalOrderId: string | null | undefined,
  customerName: string | null | undefined,
  fallbackOrderId: string,
  ext: string,
): string {
  const orderSlug = toAsciiSlug(externalOrderId ?? fallbackOrderId, 32);
  const customerSlug = customerName ? toAsciiSlug(customerName, 24) : "";
  return customerSlug
    ? `etykieta-${orderSlug}-${customerSlug}.${ext}`
    : `etykieta-${orderSlug}.${ext}`;
}

async function readStreamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk));
    } else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk));
    }
  }
  return Buffer.concat(chunks);
}

function resolveContentType(labelFormat: string | null): string {
  switch (labelFormat) {
    case "PDF":
      return "application/pdf";
    case "ZPL":
      return "application/zpl";
    case "EPL":
      return "application/epl";
    default:
      return "application/octet-stream";
  }
}

export function createDrizzleShipmentsService(
  db: DbClient,
  getVault: () => CredentialVault,
  storage: ObjectStorage,
  registry: IntegrationRegistry = defaultRegistry,
  options: { readonly temporalInspector?: TemporalWorkflowInspector } = {},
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

        const codResolution = resolveCodAmountDue(order, {
          supportedCurrencies:
            courier?.provider.toUpperCase() === "INPOST" ? ["PLN"] : undefined,
        });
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

          const fallbackMessage = (() => {
            switch (temporalState.errorCode) {
              case "WORKFLOW_TERMINATED":
                return "Shipment label creation was interrupted unexpectedly.";
              case "WORKFLOW_TIMED_OUT":
                return "Shipment label creation timed out.";
              case "WORKFLOW_CANCELLED":
                return "Shipment label creation was cancelled.";
              default:
                return "Shipment label creation failed.";
            }
          })();

          resolvedStatus = "FAILED";
          resolvedLastError =
            failedCommand?.errorMessage?.trim() || fallbackMessage;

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
              labelSizeBytes: shipmentRow.labelSizeBytes,
            }
          : null,
      };
    },

    async getShipmentLabel(
      auth: AuthContext,
      orderId: string,
    ): Promise<ShipmentLabelStream> {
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

      if (!shipmentRow || !shipmentRow.labelObjectKey) {
        throw new NotFoundError(
          `No shipping label found for order '${orderId}'.`,
        );
      }

      const [objectStream, [orderRow]] = await Promise.all([
        storage.getObjectStream(shipmentRow.labelObjectKey),
        db
          .select({
            externalOrderId: orders.externalOrderId,
            customerName: orders.customerName,
          })
          .from(orders)
          .where(
            and(eq(orders.id, orderId), eq(orders.accountId, auth.accountId)),
          )
          .limit(1),
      ]);
      if (!objectStream) {
        throw new NotFoundError(
          `Shipping label object for order '${orderId}' was not found in storage.`,
        );
      }

      const ext = sanitizeExtension(shipmentRow.labelFormat ?? "pdf");
      const filename = buildHumanLabelFilename(
        orderRow?.externalOrderId,
        orderRow?.customerName,
        orderId,
        ext,
      );

      return {
        stream: objectStream.stream,
        contentType: resolveContentType(shipmentRow.labelFormat),
        contentLength:
          objectStream.contentLength ?? shipmentRow.labelSizeBytes ?? undefined,
        filename,
      };
    },

    async getBatchShipmentLabelsPdf(
      auth: AuthContext,
      orderIds: readonly string[],
    ): Promise<BatchShipmentLabelsStream> {
      const shipmentRows = await db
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

      const latestByOrderId = new Map<string, typeof shipments.$inferSelect>();
      for (const row of shipmentRows) {
        if (!latestByOrderId.has(row.orderId)) {
          latestByOrderId.set(row.orderId, row);
        }
      }

      const mergedDoc = await PDFDocument.create();
      let mergedCount = 0;
      let skippedCount = 0;

      for (const orderId of orderIds) {
        const shipmentRow = latestByOrderId.get(orderId);
        if (
          !shipmentRow ||
          !shipmentRow.labelObjectKey ||
          (shipmentRow.labelFormat && shipmentRow.labelFormat !== "PDF")
        ) {
          skippedCount += 1;
          continue;
        }

        const objectStream = await storage.getObjectStream(
          shipmentRow.labelObjectKey,
        );
        if (!objectStream) {
          skippedCount += 1;
          continue;
        }

        const pdfBytes = await readStreamToBuffer(objectStream.stream);
        try {
          const sourceDoc = await PDFDocument.load(pdfBytes);
          const pages = await mergedDoc.copyPages(
            sourceDoc,
            sourceDoc.getPageIndices(),
          );
          for (const page of pages) {
            mergedDoc.addPage(page);
          }
          mergedCount += 1;
        } catch {
          skippedCount += 1;
        }
      }

      if (mergedCount === 0) {
        throw new NotFoundError(
          "No printable PDF shipping labels were found for the selected orders.",
        );
      }

      const mergedBytes = await mergedDoc.save();
      const mergedBuffer = Buffer.from(mergedBytes);

      return {
        stream: Readable.from(mergedBuffer),
        contentType: "application/pdf",
        contentLength: mergedBuffer.byteLength,
        filename: "etykiety-zbiorcze-100x150.pdf",
        mergedCount,
        skippedCount,
      };
    },

    async getTrackingStatus(
      auth: AuthContext,
      orderId: string,
    ): Promise<ShipmentTrackingResponse> {
      let [shipmentRow] = await db
        .select()
        .from(shipments)
        .where(
          and(
            eq(shipments.orderId, orderId),
            eq(shipments.accountId, auth.accountId),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(1);

      if (!shipmentRow) {
        const [orderWithIntegration] = await db
          .select({
            orderId: orders.id,
            externalOrderId: orders.externalOrderId,
            orderStatus: orders.status,
            integrationId: integrations.id,
            integrationProvider: integrations.provider,
            integrationStatus: integrations.status,
            encryptedCredentials: integrations.encryptedCredentials,
            config: integrations.config,
          })
          .from(orders)
          .innerJoin(
            integrations,
            and(
              eq(integrations.id, orders.integrationId),
              eq(integrations.accountId, orders.accountId),
            ),
          )
          .where(
            and(
              eq(orders.id, orderId),
              eq(orders.accountId, auth.accountId),
              isNull(orders.deletedAt),
            ),
          )
          .limit(1);

        if (
          orderWithIntegration &&
          (orderWithIntegration.orderStatus === OrderStatus.DISPATCHED ||
            orderWithIntegration.orderStatus === OrderStatus.DELIVERED) &&
          orderWithIntegration.integrationProvider.trim().toUpperCase() ===
            "ALLEGRO" &&
          orderWithIntegration.integrationStatus === "ACTIVE"
        ) {
          const decrypted = getVault().decrypt(
            orderWithIntegration.encryptedCredentials,
          );
          const resolvedBaseUrl = resolveIntegrationBaseUrl(
            orderWithIntegration.integrationProvider,
            decrypted,
            orderWithIntegration.config,
          );
          if (resolvedBaseUrl) {
            decrypted.baseUrl = resolvedBaseUrl;
          }
          const registeredAllegro = registry.getMarketplace("ALLEGRO");
          const ownsAllegroAdapter = !(
            registeredAllegro instanceof AllegroMarketplaceAdapter
          );
          const allegroAdapter =
            registeredAllegro instanceof AllegroMarketplaceAdapter
              ? registeredAllegro
              : new AllegroMarketplaceAdapter();

          let existingAllegroShipments: Awaited<
            ReturnType<AllegroMarketplaceAdapter["getExistingOrderShipments"]>
          > = [];
          try {
            existingAllegroShipments =
              await allegroAdapter.getExistingOrderShipments(
                decrypted,
                orderWithIntegration.externalOrderId,
              );
          } catch (err: unknown) {
            if (err instanceof AllegroAuthorizationError) {
              throw new UnprocessableEntityError(
                "Linked Allegro integration lacks order/shipment permissions. Re-authorize Allegro.",
              );
            }
          } finally {
            if (ownsAllegroAdapter) {
              allegroAdapter.destroy();
            }
          }

          for (const s of existingAllegroShipments) {
            const waybill = s.waybill.trim();
            if (!waybill) {
              continue;
            }
            const carrierId = s.carrierId.trim() || "ALLEGRO";
            await db
              .insert(shipments)
              .values({
                accountId: auth.accountId,
                orderId,
                integrationId: orderWithIntegration.integrationId,
                idempotencyKey: `allegro-existing:${orderWithIntegration.externalOrderId}:${waybill}`,
                carrier: carrierId,
                externalShipmentId: s.id?.trim() || waybill,
                trackingNumber: waybill,
                status: "IN_TRANSIT",
                metadata: {
                  source: "ALLEGRO_EXISTING",
                  allegroCarrierId: carrierId,
                },
              })
              .onConflictDoNothing();
          }

          const [reloaded] = await db
            .select()
            .from(shipments)
            .where(
              and(
                eq(shipments.orderId, orderId),
                eq(shipments.accountId, auth.accountId),
              ),
            )
            .orderBy(desc(shipments.createdAt))
            .limit(1);
          shipmentRow = reloaded;
        }
      }

      if (!shipmentRow) {
        throw new NotFoundError(
          `No active shipment found for order '${orderId}'.`,
        );
      }

      const parsedMeta = parseShipmentMetadata(shipmentRow.metadata);
      const source = parsedMeta.source;

      if (source === "ALLEGRO_WZA" || source === "ALLEGRO_EXISTING") {
        const { decryptedCredentials: decrypted, wzaAdapter } =
          await resolveWzaContextByIntegrationId({
            db,
            getVault,
            registry,
            accountId: auth.accountId,
            integrationId: shipmentRow.integrationId,
            mode: source === "ALLEGRO_WZA" ? "wza" : "marketplace",
            allowInactiveCourier: true,
          });

        let resolvedCarrierId = shipmentRow.carrier;
        const waybillsSet = new Set<string>();

        for (const pkg of parsedMeta.packages) {
          const pkgWaybill =
            typeof pkg["carrierWaybill"] === "string"
              ? pkg["carrierWaybill"].trim()
              : "";
          if (pkgWaybill.length > 0) {
            waybillsSet.add(pkgWaybill);
          }
          if (
            typeof pkg["carrierId"] === "string" &&
            pkg["carrierId"].trim().length > 0
          ) {
            resolvedCarrierId = pkg["carrierId"].trim();
          }
        }

        if (
          waybillsSet.size === 0 &&
          shipmentRow.trackingNumber.trim().length > 0 &&
          shipmentRow.trackingNumber.trim() !== "PENDING"
        ) {
          waybillsSet.add(shipmentRow.trackingNumber.trim());
        }

        if (waybillsSet.size === 0) {
          const rawCreatedIds = parsedMeta.createdShipmentIds.filter((id) =>
            isAllegroWzaShipmentUuid(id),
          );
          const wzaIdsToCheck =
            rawCreatedIds.length > 0
              ? rawCreatedIds
              : isAllegroWzaShipmentUuid(shipmentRow.externalShipmentId)
                ? [shipmentRow.externalShipmentId]
                : [];

          const refreshedPackages: Array<{
            readonly packageIndex: number;
            readonly carrierId: string | null;
            readonly carrierWaybill: string | null;
            readonly shipmentId: string;
          }> = [];

          try {
            for (const wzaId of wzaIdsToCheck) {
              const details = await wzaAdapter.getShipmentDetails(
                decrypted,
                wzaId,
              );
              const extracted = extractAllegroPackageWaybills(details);
              for (const entry of extracted) {
                if (entry.carrierId) {
                  resolvedCarrierId = entry.carrierId;
                }
                if (entry.carrierWaybill) {
                  waybillsSet.add(entry.carrierWaybill);
                }
                refreshedPackages.push({
                  packageIndex: refreshedPackages.length,
                  carrierId: entry.carrierId,
                  carrierWaybill: entry.carrierWaybill,
                  shipmentId: wzaId,
                });
              }
            }
          } catch (err: unknown) {
            if (err instanceof AllegroAuthorizationError) {
              throw new UnprocessableEntityError(
                "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:read). Re-authorize Allegro.",
              );
            }
            throw err;
          }

          if (waybillsSet.size > 0) {
            const firstFoundWaybill = Array.from(waybillsSet)[0] ?? "PENDING";
            const existingMeta = isRecord(shipmentRow.metadata)
              ? shipmentRow.metadata
              : {};
            await db
              .update(shipments)
              .set({
                carrier: resolvedCarrierId,
                trackingNumber: firstFoundWaybill,
                metadata: {
                  ...existingMeta,
                  packages: refreshedPackages,
                },
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(shipments.id, shipmentRow.id),
                  eq(shipments.accountId, auth.accountId),
                ),
              );
          }
        }

        const waybills = Array.from(waybillsSet);
        if (waybills.length === 0) {
          return {
            orderId,
            shipmentId: shipmentRow.externalShipmentId,
            carrier: resolvedCarrierId,
            tracking: {
              trackingNumber: "PENDING",
              status: "PENDING",
              statusDescription: "Waybill is not yet available from carrier.",
              timestamp: shipmentRow.updatedAt.toISOString(),
              isDelivered: false,
            },
          };
        }

        let trackingResponse;
        try {
          trackingResponse = await wzaAdapter.getCarrierTracking(
            decrypted,
            resolvedCarrierId,
            waybills,
          );
        } catch (err: unknown) {
          if (err instanceof AllegroAuthorizationError) {
            throw new UnprocessableEntityError(
              "Linked Allegro integration lacks order/shipment permissions. Re-authorize Allegro.",
            );
          }
          throw err;
        }

        const primaryWaybill = waybills[0] ?? shipmentRow.trackingNumber;
        const waybillEntry =
          trackingResponse.waybills.find((w) => w.waybill === primaryWaybill) ??
          trackingResponse.waybills[0];
        const statuses = waybillEntry?.trackingDetails?.statuses ?? [];
        const latest = statuses[statuses.length - 1];
        const code = latest?.code?.trim() || "PENDING";
        const allWaybillsDelivered =
          waybills.length > 0 &&
          waybills.every((wb) => {
            const entry = trackingResponse.waybills.find(
              (w) => w.waybill === wb,
            );
            const wbStatuses = entry?.trackingDetails?.statuses ?? [];
            const wbLatest = wbStatuses[wbStatuses.length - 1];
            return wbLatest?.code?.trim().toUpperCase() === "DELIVERED";
          });
        const isDelivered = allWaybillsDelivered;

        await persistShipmentTrackingProgress(db, {
          accountId: auth.accountId,
          shipmentId: shipmentRow.id,
          orderId: shipmentRow.orderId,
          currentShipmentStatus: shipmentRow.status,
          trackingCode: code,
          isDelivered,
          actorId: "carrier-tracking-sync",
          actorType: "SYSTEM",
        });

        return {
          orderId,
          shipmentId: shipmentRow.externalShipmentId,
          carrier: resolvedCarrierId,
          tracking: {
            trackingNumber: primaryWaybill,
            status: code,
            statusDescription: latest?.description ?? undefined,
            timestamp:
              latest?.occurredAt ??
              waybillEntry?.trackingDetails?.updatedAt ??
              shipmentRow.updatedAt.toISOString(),
            isDelivered,
          },
        };
      }

      const [courier] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, shipmentRow.integrationId),
            eq(integrations.accountId, auth.accountId),
            eq(integrations.status, "ACTIVE"),
          ),
        )
        .limit(1);

      if (!courier) {
        throw new NotFoundError(
          `Active courier integration '${shipmentRow.carrier}' was not found.`,
        );
      }

      const adapter = registry.getCourier(shipmentRow.carrier);
      if (!adapter) {
        throw new UnprocessableEntityError(
          `Courier adapter '${shipmentRow.carrier}' is not registered.`,
        );
      }

      const decrypted = getVault().decrypt(courier.encryptedCredentials);
      const resolvedBaseUrl = resolveIntegrationBaseUrl(
        courier.provider,
        decrypted,
        courier.config,
      );
      if (resolvedBaseUrl) {
        decrypted.baseUrl = resolvedBaseUrl;
      }
      const tracking = await adapter.getTrackingStatus(
        decrypted,
        shipmentRow.trackingNumber,
      );

      await persistShipmentTrackingProgress(db, {
        accountId: auth.accountId,
        shipmentId: shipmentRow.id,
        orderId: shipmentRow.orderId,
        currentShipmentStatus: shipmentRow.status,
        trackingCode: tracking.status,
        isDelivered: tracking.isDelivered,
        actorId: "carrier-tracking-sync",
        actorType: "SYSTEM",
      });

      return {
        orderId,
        shipmentId: shipmentRow.externalShipmentId,
        carrier: shipmentRow.carrier,
        tracking,
      };
    },

    async getWzaDeliveryProposals(
      auth: AuthContext,
      orderId: string,
      courierIntegrationId?: string,
    ): Promise<WzaDeliveryProposalsResponse> {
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
      } = await resolveWzaContextByIntegrationId({
        db,
        getVault,
        registry,
        accountId: auth.accountId,
        integrationId: wzaIntegration.id,
        mode: "wza",
        expectedOrderIntegrationId: order.integrationId,
        preloadedIntegration: wzaIntegration,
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
      }

      const deliveryOptions = (rawProposals.deliveryOptions ?? []).map(
        (opt) => ({
          deliveryMethodId:
            opt.deliveryMethodId ?? opt.id?.deliveryMethodId ?? null,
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
          additionalProperties: (opt.additionalProperties ?? []).map(
            (prop) => ({
              id: prop.id,
              name: prop.name ?? null,
              description: prop.description ?? null,
              required: prop.required ?? false,
              options: prop.options ?? [],
            }),
          ),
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
        }),
      );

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
    },

    async cancelShipment(
      auth: AuthContext,
      orderId: string,
    ): Promise<CancelShipmentResponse> {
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
        throw new NotFoundError(
          `No active shipment found for order '${orderId}'.`,
        );
      }

      const parsedMeta = parseShipmentMetadata(shipmentRow.metadata);
      const source = parsedMeta.source;
      const targetShipmentIds =
        parsedMeta.createdShipmentIds.length > 0
          ? parsedMeta.createdShipmentIds
          : [shipmentRow.externalShipmentId];

      if (source === "ALLEGRO_WZA") {
        const { decryptedCredentials: decrypted, wzaAdapter } =
          await resolveWzaContextByIntegrationId({
            db,
            getVault,
            registry,
            accountId: auth.accountId,
            integrationId: shipmentRow.integrationId,
            mode: "wza",
            allowInactiveCourier: true,
          });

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
          const adapter = registry.getCourier(courier.provider);
          if (adapter) {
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
              await adapter.cancelShipment(
                decrypted,
                shipmentRow.externalShipmentId,
              );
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
    },

    async downloadWzaProtocolPdf(
      auth: AuthContext,
      orderIds: readonly string[],
    ): Promise<ShipmentLabelStream> {
      const ctx = await resolveWzaBatchContext(auth, orderIds);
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
      }

      return {
        stream: Readable.from(pdfBuffer),
        contentType: "application/pdf",
        contentLength: pdfBuffer.byteLength,
        filename: "protokol-nadania-wza.pdf",
      };
    },

    async getWzaPickupProposals(
      auth: AuthContext,
      input: WzaPickupProposalsRequest,
    ): Promise<WzaPickupProposalsResponse> {
      const ctx = await resolveWzaBatchContext(auth, input.orderIds);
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
    },

    async createWzaPickup(
      auth: AuthContext,
      input: WzaCreatePickupRequest,
    ): Promise<WzaCreatePickupResponse> {
      const ctx = await resolveWzaBatchContext(auth, input.orderIds);
      const address =
        input.address ?? ctx.defaultPickupAddress ?? ctx.senderAddress;
      if (!address) {
        throw new UnprocessableEntityError(
          "Pickup address is required. Configure defaultPickupAddress or senderAddress on ALLEGRO_WZA or provide address in request.",
        );
      }

      let cmdResult;
      try {
        cmdResult = await ctx.wzaAdapter.createPickup(
          ctx.decryptedCredentials,
          {
            shipmentIds: ctx.shipmentIds,
            address,
            pickupTime: input.pickupTime,
          },
        );
      } catch (err: unknown) {
        if (err instanceof AllegroAuthorizationError) {
          throw new UnprocessableEntityError(
            "Linked Allegro integration lacks shipment permissions (allegro:api:shipments:write). Re-authorize Allegro.",
          );
        }
        throw err;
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
    },
  };

  async function resolveWzaBatchContext(
    auth: AuthContext,
    orderIds: readonly string[],
  ): Promise<{
    readonly wzaIntegrationId: string;
    readonly shipmentRows: readonly (typeof shipments.$inferSelect)[];
    readonly shipmentIds: readonly string[];
    readonly decryptedCredentials: Record<string, unknown>;
    readonly wzaAdapter: AllegroWzaCourierAdapter;
    readonly defaultPickupAddress?: Address;
    readonly senderAddress?: Address;
    readonly primaryCarrierId?: string;
  }> {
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
      defaultPickupAddress,
      senderAddress,
      primaryCarrierId: wzaRows[0]?.carrier,
    };
  }
}
