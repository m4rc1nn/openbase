import { createHash, randomUUID } from "node:crypto";
import {
  and,
  applyStockAdjustmentInTx,
  asc,
  deliveries,
  deliveryItems,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  integrations,
  inventoryBulkAdjustments,
  InventoryDomainError,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  inventoryReservations,
  isNull,
  lt,
  or,
  orders,
  outboxEvents,
  productListings,
  products,
  productVariants,
  sql,
  toInventoryLotDto,
  variantInventoryRevisions,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import { escapeLikePattern } from "../lib/sql";
import {
  computeSellableStock,
  computeUnreservedStock,
  InventoryMovementType,
  InventoryReferenceType,
  OrderStatus,
  isValidIsoCalendarDate,
  OUTBOX_WORKFLOW_MAP,
  toAuditActorType,
  type BulkStockAdjustmentItemResult,
  type BulkStockAdjustmentRequest,
  type BulkStockAdjustmentResponse,
  type InventoryLevel,
  type InventoryLevelsQuery,
  type InventoryLot,
  type InventoryLotsQuery,
  type InventoryMovement,
  type InventoryMovementsQuery,
  type InventoryReservation,
  type InventoryReservationsQuery,
  type ListInventoryLevelsResponse,
  type ListInventoryLotsResponse,
  type ListInventoryMovementsResponse,
  type ListInventoryReservationsResponse,
  type StockAdjustmentRequest,
  type StockAdjustmentResponse,
  type TriggerInventorySyncRequest,
  type TriggerInventorySyncResponse,
  type UpdateInventoryLotRequest,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import {
  isPgUniqueViolation,
  mapInventoryDomainError,
} from "../lib/inventory/errors";
import { decodeOrdersCursor, encodeOrdersCursor } from "./orders.service";

const ORDER_STATUS_LOOKUP: Readonly<
  Record<
    (typeof orders.$inferSelect)["status"],
    OrderStatus
  >
> = {
  NEW: OrderStatus.NEW,
  PAID: OrderStatus.PAID,
  PACKED: OrderStatus.PACKED,
  DISPATCHED: OrderStatus.DISPATCHED,
  DELIVERED: OrderStatus.DELIVERED,
  CANCELLED: OrderStatus.CANCELLED,
  RETURNED: OrderStatus.RETURNED,
};

export interface InventoryService {
  listInventoryLevels(
    auth: AuthContext,
    query: InventoryLevelsQuery,
  ): Promise<ListInventoryLevelsResponse>;
  adjustStock(
    auth: AuthContext,
    input: StockAdjustmentRequest,
    idempotencyKey?: string,
  ): Promise<StockAdjustmentResponse>;
  bulkAdjustStock(
    auth: AuthContext,
    input: BulkStockAdjustmentRequest,
    idempotencyKey?: string,
  ): Promise<BulkStockAdjustmentResponse>;
  listInventoryMovements(
    auth: AuthContext,
    query: InventoryMovementsQuery,
  ): Promise<ListInventoryMovementsResponse>;
  listInventoryReservations(
    auth: AuthContext,
    query: InventoryReservationsQuery,
  ): Promise<ListInventoryReservationsResponse>;
  listInventoryLots(
    auth: AuthContext,
    query: InventoryLotsQuery,
  ): Promise<ListInventoryLotsResponse>;
  updateInventoryLot(
    auth: AuthContext,
    lotId: string,
    input: UpdateInventoryLotRequest,
  ): Promise<InventoryLot>;
  triggerInventorySync(
    auth: AuthContext,
    input: TriggerInventorySyncRequest,
  ): Promise<TriggerInventorySyncResponse>;
}

function hashBulkPayload(input: BulkStockAdjustmentRequest): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function toMovementType(value: string): InventoryMovementType {
  switch (value) {
    case "RECEIPT":
      return InventoryMovementType.RECEIPT;
    case "OPENING_BALANCE":
      return InventoryMovementType.OPENING_BALANCE;
    case "RESERVATION":
      return InventoryMovementType.RESERVATION;
    case "RELEASE":
      return InventoryMovementType.RELEASE;
    case "DISPATCH":
      return InventoryMovementType.DISPATCH;
    case "RETURN":
      return InventoryMovementType.RETURN;
    default:
      return InventoryMovementType.ADJUSTMENT;
  }
}

function toReferenceType(value: string): InventoryReferenceType {
  switch (value) {
    case "ORDER":
      return InventoryReferenceType.ORDER;
    case "IMPORT":
      return InventoryReferenceType.IMPORT;
    case "DELIVERY":
      return InventoryReferenceType.DELIVERY;
    default:
      return InventoryReferenceType.MANUAL;
  }
}

export function createDrizzleInventoryService(db: DbClient): InventoryService {
  return {
    async listInventoryLevels(
      auth: AuthContext,
      query: InventoryLevelsQuery,
    ): Promise<ListInventoryLevelsResponse> {
      const limit = query.limit ?? 50;
      const conditions: SQL[] = [
        eq(inventoryLevels.accountId, auth.accountId),
        isNull(productVariants.deletedAt),
        isNull(products.deletedAt),
      ];

      if (query.variantId) {
        conditions.push(eq(inventoryLevels.variantId, query.variantId));
      }
      if (query.sku) {
        conditions.push(
          ilike(productVariants.sku, `%${escapeLikePattern(query.sku)}%`),
        );
      }
      if (query.search) {
        const pattern = `%${escapeLikePattern(query.search)}%`;
        const searchCond = or(
          ilike(productVariants.sku, pattern),
          ilike(productVariants.ean, pattern),
          ilike(productVariants.name, pattern),
          ilike(products.name, pattern),
        );
        if (searchCond) {
          conditions.push(searchCond);
        }
      }
      if (query.hasLowStock) {
        conditions.push(
          sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved} - ${inventoryLevels.safetyStock}) <= 0`,
        );
      }
      if (query.hasShortage) {
        conditions.push(
          sql`(${inventoryLevels.onHand} - ${inventoryLevels.reserved}) < 0`,
        );
      }

      if (query.cursor) {
        const decoded = decodeOrdersCursor(query.cursor);
        const cursorCond = or(
          lt(inventoryLevels.updatedAt, decoded.createdAt),
          and(
            eq(inventoryLevels.updatedAt, decoded.createdAt),
            lt(inventoryLevels.id, decoded.id),
          ),
        );
        if (cursorCond) {
          conditions.push(cursorCond);
        }
      }

      const rows = await db
        .select({
          level: inventoryLevels,
          variant: productVariants,
          productName: products.name,
          revision: variantInventoryRevisions.revision,
        })
        .from(inventoryLevels)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, inventoryLevels.variantId),
            eq(productVariants.accountId, inventoryLevels.accountId),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            eq(products.accountId, productVariants.accountId),
          ),
        )
        .leftJoin(
          variantInventoryRevisions,
          and(
            eq(variantInventoryRevisions.accountId, inventoryLevels.accountId),
            eq(variantInventoryRevisions.variantId, inventoryLevels.variantId),
          ),
        )
        .where(and(...conditions))
        .orderBy(desc(inventoryLevels.updatedAt), desc(inventoryLevels.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];

      const data: InventoryLevel[] = pageRows.map((row) => ({
        id: row.level.id,
        accountId: row.level.accountId,
        variantId: row.level.variantId,
        productId: row.variant.productId,
        productName: row.productName,
        variantName: row.variant.name,
        sku: row.variant.sku,
        ean: row.variant.ean,
        onHand: row.level.onHand,
        reserved: row.level.reserved,
        unreserved: computeUnreservedStock(
          row.level.onHand,
          row.level.reserved,
        ),
        safetyStock: row.level.safetyStock,
        minStockAlert: row.level.minStockAlert ?? null,
        sellable: computeSellableStock(
          row.level.onHand,
          row.level.reserved,
          row.level.safetyStock,
        ),
        stockVersion: row.level.stockVersion,
        aggregateRevision: row.revision ?? 0,
        updatedAt: row.level.updatedAt.toISOString(),
      }));

      return {
        data,
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(lastRow.level.updatedAt, lastRow.level.id)
              : null,
          hasMore,
          limit,
        },
      };
    },

    async adjustStock(
      auth: AuthContext,
      input: StockAdjustmentRequest,
      idempotencyKey?: string,
    ): Promise<StockAdjustmentResponse> {
      try {
        return await db.transaction(async (tx) => {
          return applyStockAdjustmentInTx(tx, {
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: toAuditActorType(auth.actorType),
            idempotencyKey,
            input,
          });
        });
      } catch (err) {
        mapInventoryDomainError(err);
      }
    },

    async bulkAdjustStock(
      auth: AuthContext,
      input: BulkStockAdjustmentRequest,
      idempotencyKey?: string,
    ): Promise<BulkStockAdjustmentResponse> {
      const requestHash = hashBulkPayload(input);

      if (idempotencyKey) {
        const [existing] = await db
          .select()
          .from(inventoryBulkAdjustments)
          .where(
            and(
              eq(inventoryBulkAdjustments.accountId, auth.accountId),
              eq(inventoryBulkAdjustments.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);

        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new UnprocessableEntityError(
              "Idempotency-Key has already been used with a different bulk stock adjustment payload.",
            );
          }
          return {
            ...existing.responsePayload,
            replayed: true,
          };
        }
      }

      const results: BulkStockAdjustmentItemResult[] = [];
      let appliedCount = 0;
      let conflictCount = 0;
      let errorCount = 0;

      for (const item of input.items) {
        try {
          const outcome = await db.transaction(async (tx) =>
            applyStockAdjustmentInTx(tx, {
              accountId: auth.accountId,
              actorId: auth.actorId,
              actorType: toAuditActorType(auth.actorType),
              input: item,
            }),
          );
          appliedCount += 1;
          results.push({
            variantId: item.variantId,
            status: "APPLIED",
            level: outcome.level,
          });
        } catch (err) {
          if (
            err instanceof InventoryDomainError &&
            err.code === "STOCK_VERSION_CONFLICT"
          ) {
            conflictCount += 1;
            results.push({
              variantId: item.variantId,
              status: "CONFLICT",
              error: err.message,
            });
          } else {
            errorCount += 1;
            results.push({
              variantId: item.variantId,
              status: "ERROR",
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      const response: BulkStockAdjustmentResponse = {
        replayed: false,
        appliedCount,
        conflictCount,
        errorCount,
        results,
      };

      if (idempotencyKey) {
        try {
          await db.insert(inventoryBulkAdjustments).values({
            accountId: auth.accountId,
            idempotencyKey,
            requestHash,
            responsePayload: response,
          });
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            const [concurrent] = await db
              .select()
              .from(inventoryBulkAdjustments)
              .where(
                and(
                  eq(inventoryBulkAdjustments.accountId, auth.accountId),
                  eq(inventoryBulkAdjustments.idempotencyKey, idempotencyKey),
                ),
              )
              .limit(1);
            if (concurrent && concurrent.requestHash === requestHash) {
              return { ...concurrent.responsePayload, replayed: true };
            }
          }
          throw err;
        }
      }

      return response;
    },

    async listInventoryMovements(
      auth: AuthContext,
      query: InventoryMovementsQuery,
    ): Promise<ListInventoryMovementsResponse> {
      const limit = query.limit ?? 50;
      const conditions: SQL[] = [
        eq(inventoryMovements.accountId, auth.accountId),
      ];

      if (query.variantId) {
        conditions.push(eq(inventoryMovements.variantId, query.variantId));
      }
      if (query.type) {
        conditions.push(eq(inventoryMovements.type, query.type));
      }

      if (query.cursor) {
        const decoded = decodeOrdersCursor(query.cursor);
        const cursorCond = or(
          lt(inventoryMovements.createdAt, decoded.createdAt),
          and(
            eq(inventoryMovements.createdAt, decoded.createdAt),
            lt(inventoryMovements.id, decoded.id),
          ),
        );
        if (cursorCond) {
          conditions.push(cursorCond);
        }
      }

      const rows = await db
        .select({
          movement: inventoryMovements,
          sku: productVariants.sku,
          productId: products.id,
          productName: products.name,
        })
        .from(inventoryMovements)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, inventoryMovements.variantId),
            eq(productVariants.accountId, inventoryMovements.accountId),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            eq(products.accountId, productVariants.accountId),
          ),
        )
        .where(and(...conditions))
        .orderBy(
          desc(inventoryMovements.createdAt),
          desc(inventoryMovements.id),
        )
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = pageRows[pageRows.length - 1];

      const data: InventoryMovement[] = pageRows.map((row) => ({
        id: row.movement.id,
        accountId: row.movement.accountId,
        variantId: row.movement.variantId,
        productId: row.productId,
        productName: row.productName,
        sku: row.sku,
        type: toMovementType(row.movement.type),
        deltaOnHand: row.movement.deltaOnHand,
        deltaReserved: row.movement.deltaReserved,
        resultingOnHand: row.movement.resultingOnHand,
        resultingReserved: row.movement.resultingReserved,
        resultingStockVersion: row.movement.resultingStockVersion,
        resultingAggregateRevision: row.movement.resultingAggregateRevision,
        expiresAt: row.movement.expiresAt ?? null,
        reason: row.movement.reason,
        referenceType: toReferenceType(row.movement.referenceType),
        referenceId: row.movement.referenceId,
        actorId: row.movement.actorId,
        actorType: row.movement.actorType,
        createdAt: row.movement.createdAt.toISOString(),
      }));

      return {
        data,
        pageInfo: {
          nextCursor:
            hasMore && lastRow
              ? encodeOrdersCursor(
                  lastRow.movement.createdAt,
                  lastRow.movement.id,
                )
              : null,
          hasMore,
          limit,
        },
      };
    },

    async listInventoryReservations(
      auth: AuthContext,
      query: InventoryReservationsQuery,
    ): Promise<ListInventoryReservationsResponse> {
      const limit = query.limit ?? 50;
      const conditions: SQL[] = [
        eq(inventoryReservations.accountId, auth.accountId),
      ];
      if (query.variantId) {
        conditions.push(eq(inventoryReservations.variantId, query.variantId));
      }
      if (query.status) {
        conditions.push(eq(inventoryReservations.status, query.status));
      }

      const rows = await db
        .select({
          reservation: inventoryReservations,
          externalOrderId: orders.externalOrderId,
          orderStatus: orders.status,
        })
        .from(inventoryReservations)
        .leftJoin(
          orders,
          and(
            eq(orders.id, inventoryReservations.orderId),
            eq(orders.accountId, inventoryReservations.accountId),
          ),
        )
        .where(and(...conditions))
        .orderBy(
          desc(inventoryReservations.createdAt),
          desc(inventoryReservations.id),
        )
        .limit(limit);

      const data: InventoryReservation[] = rows.map((row) => ({
        id: row.reservation.id,
        accountId: row.reservation.accountId,
        orderId: row.reservation.orderId,
        orderItemId: row.reservation.orderItemId,
        externalOrderId: row.externalOrderId ?? undefined,
        orderStatus: row.orderStatus
          ? ORDER_STATUS_LOOKUP[row.orderStatus]
          : undefined,
        variantId: row.reservation.variantId,
        quantity: row.reservation.quantity,
        status: row.reservation.status,
        createdAt: row.reservation.createdAt.toISOString(),
        updatedAt: row.reservation.updatedAt.toISOString(),
      }));

      return { data };
    },

    async listInventoryLots(
      auth: AuthContext,
      query: InventoryLotsQuery,
    ): Promise<ListInventoryLotsResponse> {
      const limit = query.limit ?? 50;
      const conditions: SQL[] = [eq(inventoryLots.accountId, auth.accountId)];
      if (query.variantId) {
        conditions.push(eq(inventoryLots.variantId, query.variantId));
      }
      if (query.depletedOnly === true) {
        conditions.push(eq(inventoryLots.remainingQuantity, 0));
      } else if (query.activeOnly !== false) {
        conditions.push(gt(inventoryLots.remainingQuantity, 0));
      }

      const orderClauses =
        query.depletedOnly === true
          ? [desc(inventoryLots.receivedAt), desc(inventoryLots.id)]
          : [
              sql`${inventoryLots.expiresAt} ASC NULLS LAST`,
              asc(inventoryLots.receivedAt),
              asc(inventoryLots.id),
            ];

      const rows = await db
        .select({
          lot: inventoryLots,
          deliveryId: deliveries.id,
          deliveryItemId: deliveryItems.id,
          deliveryNumber: deliveries.number,
        })
        .from(inventoryLots)
        .leftJoin(
          deliveryItems,
          and(
            eq(deliveryItems.accountId, inventoryLots.accountId),
            eq(deliveryItems.lotId, inventoryLots.id),
          ),
        )
        .leftJoin(
          deliveries,
          and(
            eq(deliveries.accountId, deliveryItems.accountId),
            eq(deliveries.id, deliveryItems.deliveryId),
            isNull(deliveries.deletedAt),
          ),
        )
        .where(and(...conditions))
        .orderBy(...orderClauses)
        .limit(limit);

      return {
        data: rows.map((row) =>
          toInventoryLotDto(row.lot, {
            deliveryId: row.deliveryId ?? null,
            deliveryItemId: row.deliveryId
              ? (row.deliveryItemId ?? null)
              : null,
            deliveryNumber: row.deliveryNumber ?? null,
          }),
        ),
      };
    },

    async updateInventoryLot(
      auth: AuthContext,
      lotId: string,
      input: UpdateInventoryLotRequest,
    ): Promise<InventoryLot> {
      const normalizedExpiresAt =
        input.expiresAt !== null ? input.expiresAt.trim() : null;
      if (
        normalizedExpiresAt !== null &&
        !isValidIsoCalendarDate(normalizedExpiresAt)
      ) {
        throw new UnprocessableEntityError(
          `Invalid expiry date '${normalizedExpiresAt}'. Expected YYYY-MM-DD.`,
        );
      }

      return db.transaction(async (tx) => {
        // Lock the linked active delivery before locking the lot to match
        // updateDelivery/deleteDelivery lock order.
        const [linkedDelivery] = await tx
          .select({
            deliveryItemId: deliveryItems.id,
            deliveryId: deliveries.id,
            deliveryNumber: deliveries.number,
          })
          .from(deliveryItems)
          .innerJoin(
            deliveries,
            and(
              eq(deliveries.accountId, deliveryItems.accountId),
              eq(deliveries.id, deliveryItems.deliveryId),
              isNull(deliveries.deletedAt),
            ),
          )
          .where(
            and(
              eq(deliveryItems.accountId, auth.accountId),
              eq(deliveryItems.lotId, lotId),
            ),
          )
          .limit(1)
          .for("update", { of: deliveries });

        const [existingLot] = await tx
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              eq(inventoryLots.id, lotId),
            ),
          )
          .for("update");

        if (!existingLot) {
          throw new NotFoundError(`Inventory lot '${lotId}' not found.`);
        }

        const now = new Date();
        const [updatedLot] = await tx
          .update(inventoryLots)
          .set({
            expiresAt: normalizedExpiresAt,
            updatedAt: now,
          })
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              eq(inventoryLots.id, lotId),
            ),
          )
          .returning();

        if (!updatedLot) {
          throw new Error("Failed to update inventory lot.");
        }

        if (linkedDelivery) {
          await tx
            .update(deliveryItems)
            .set({
              expiresAt: normalizedExpiresAt,
              updatedAt: now,
            })
            .where(
              and(
                eq(deliveryItems.accountId, auth.accountId),
                eq(deliveryItems.id, linkedDelivery.deliveryItemId),
              ),
            );

          await tx
            .update(deliveries)
            .set({
              updatedAt: now,
            })
            .where(
              and(
                eq(deliveries.accountId, auth.accountId),
                eq(deliveries.id, linkedDelivery.deliveryId),
              ),
            );
        }

        return toInventoryLotDto(updatedLot, {
          deliveryId: linkedDelivery?.deliveryId ?? null,
          deliveryItemId: linkedDelivery?.deliveryItemId ?? null,
          deliveryNumber: linkedDelivery?.deliveryNumber ?? null,
        });
      });
    },

    async triggerInventorySync(
      auth: AuthContext,
      input: TriggerInventorySyncRequest,
    ): Promise<TriggerInventorySyncResponse> {
      return db.transaction(async (tx) => {
        const [integration] = await tx
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.accountId, auth.accountId),
              eq(integrations.id, input.integrationId),
            ),
          )
          .limit(1);

        if (!integration) {
          throw new NotFoundError(
            `Integration '${input.integrationId}' not found.`,
          );
        }

        if (
          integration.type !== "MARKETPLACE" ||
          integration.status !== "ACTIVE"
        ) {
          throw new UnprocessableEntityError(
            "Inventory sync requires an ACTIVE MARKETPLACE integration.",
          );
        }

        const listingConditions: SQL[] = [
          eq(productListings.accountId, auth.accountId),
          eq(productListings.integrationId, input.integrationId),
          eq(productListings.syncStockEnabled, true),
        ];

        if (input.variantIds && input.variantIds.length > 0) {
          listingConditions.push(
            inArray(productListings.variantId, input.variantIds),
          );
        }

        if (input.listingIds && input.listingIds.length > 0) {
          listingConditions.push(inArray(productListings.id, input.listingIds));
        }

        if (input.listingIds && input.listingIds.length > 0) {
          listingConditions.push(inArray(productListings.id, input.listingIds));
        }

        const listings = await tx
          .select({
            listingId: productListings.id,
            variantId: productListings.variantId,
            revision: variantInventoryRevisions.revision,
          })
          .from(productListings)
          .leftJoin(
            variantInventoryRevisions,
            and(
              eq(
                variantInventoryRevisions.accountId,
                productListings.accountId,
              ),
              eq(
                variantInventoryRevisions.variantId,
                productListings.variantId,
              ),
            ),
          )
          .where(and(...listingConditions));

        if (listings.length === 0) {
          return {
            integrationId: input.integrationId,
            enqueuedListings: 0,
          };
        }

        const uniqueVariantIds = [
          ...new Set(listings.map((item) => item.variantId)),
        ].sort();
        const now = new Date();
        const nextRevisionByVariant = new Map<string, number>();

        for (const variantId of uniqueVariantIds) {
          await tx
            .insert(variantInventoryRevisions)
            .values({
              accountId: auth.accountId,
              variantId,
              revision: 0,
            })
            .onConflictDoNothing();

          const [updatedRev] = await tx
            .update(variantInventoryRevisions)
            .set({
              revision: sql`${variantInventoryRevisions.revision} + 1`,
              updatedAt: now,
            })
            .where(
              and(
                eq(variantInventoryRevisions.accountId, auth.accountId),
                eq(variantInventoryRevisions.variantId, variantId),
              ),
            )
            .returning({ revision: variantInventoryRevisions.revision });

          nextRevisionByVariant.set(variantId, updatedRev?.revision ?? 1);
        }

        for (const item of listings) {
          const rev = nextRevisionByVariant.get(item.variantId) ?? 1;
          await tx
            .update(productListings)
            .set({
              requestedVersion: sql`GREATEST(${productListings.requestedVersion}, ${rev})`,
              updatedAt: now,
            })
            .where(eq(productListings.id, item.listingId));
        }

        await tx
          .insert(outboxEvents)
          .values(
            listings.map((item) => {
              const rev = nextRevisionByVariant.get(item.variantId) ?? 1;
              return {
                accountId: auth.accountId,
                eventType: OUTBOX_WORKFLOW_MAP.syncInventoryWorkflow,
                aggregateType: "product_listing",
                aggregateId: item.listingId,
                payload: {
                  integrationId: input.integrationId,
                  listingId: item.listingId,
                  variantId: item.variantId,
                  requestedRevision: rev,
                },
                deduplicationKey: `inventory-sync-manual:${item.listingId}:${rev}:${randomUUID()}`,
              };
            }),
          )
          .onConflictDoNothing();

        return {
          integrationId: input.integrationId,
          enqueuedListings: listings.length,
        };
      });
    },
  };
}
