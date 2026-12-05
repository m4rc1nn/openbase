import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import {
  integrations,
  orders,
  outboxEvents,
  shipments,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import { sanitizeExtension, type ObjectStorage } from "@openbase/storage";
import {
  defaultRegistry,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { AuthContext } from "@openbase/authorization";
import {
  LabelFormat,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  resolveIntegrationBaseUrl,
  type DispatchShipmentRequest,
  type DispatchShipmentResponse,
  type ShipmentDispatchStatusResponse,
  type ShipmentTrackingResponse,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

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
  getBatchShipmentLabelsPdf(
    auth: AuthContext,
    orderIds: readonly string[],
  ): Promise<BatchShipmentLabelsStream>;
  getTrackingStatus(
    auth: AuthContext,
    orderId: string,
  ): Promise<ShipmentTrackingResponse>;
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
            integrationId: orders.integrationId,
            status: orders.status,
            paymentStatus: orders.paymentStatus,
            totalGross: orders.totalGross,
            currency: orders.currency,
            metadata: orders.metadata,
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
          .for("update")
          .limit(1);

        if (!order) {
          throw new NotFoundError(`Order '${input.orderId}' was not found.`);
        }

        if (
          order.status === "CANCELLED" ||
          order.status === "RETURNED" ||
          order.status === "DISPATCHED"
        ) {
          if (
            order.status === "CANCELLED" ||
            order.status === "RETURNED" ||
            order.status === "DISPATCHED"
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
              })
              .from(integrations)
              .where(
                and(
                  eq(integrations.id, input.courierIntegrationId),
                  eq(integrations.accountId, auth.accountId),
                ),
              )
              .limit(1);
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

            const codResolution = resolveCodAmountDue(order, {
              supportedCurrencies:
                courier?.provider.toUpperCase() === "INPOST" ? ["PLN"] : undefined,
            });
            if (codResolution.status === "BLOCKED") {
              throw new UnprocessableEntityError(codResolution.reason);
              if (
                foundCourier.type !== "COURIER" ||
                foundCourier.status !== "ACTIVE"
              ) {
                throw new UnprocessableEntityError(
                  `Integration '${input.courierIntegrationId}' is not an active courier integration.`,
                );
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
                        weightKg: input.package.weight,
                        widthMm: input.package.width ?? 200,
                        heightMm: input.package.height ?? 100,
                        lengthMm: input.package.length ?? 300,
                      },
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
            isNull(shipments.cancelledAt),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(1);

      return {
        dispatchId: event.id,
        orderId: event.aggregateId,
        status: event.status,
        retryCount: event.retryCount,
        lastError: event.lastError,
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
      const [shipmentRow] = await db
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
        throw new NotFoundError(
          `No active shipment found for order '${orderId}'.`,
        );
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

      return {
        orderId,
        shipmentId: shipmentRow.externalShipmentId,
        carrier: shipmentRow.carrier,
        tracking,
      };
    },
  };
}
