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
  isValidIsoCalendarDate,
  OUTBOX_WORKFLOW_MAP,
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
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import {
  isPgUniqueViolation,
  mapInventoryDomainError,
} from "../lib/inventory/errors";
import { decodeOrdersCursor, encodeOrdersCursor } from "./orders.service";

function productSearch(value: string) {
  const pattern = `%${escapeLikePattern(value)}%`;
  return sql`(${productVariants.sku} ilike ${pattern} or ${productVariants.ean} ilike ${pattern} or ${productVariants.name} ilike ${pattern} or ${products.name} ilike ${pattern})`;
}

function lotExpiry(filter: NonNullable<InventoryLotsQuery["expiry"]>) {
  if (filter === "expired")
    return sql`${inventoryLots.expiresAt} < current_date`;
  if (filter === "undated") return isNull(inventoryLots.expiresAt);
  return sql`${inventoryLots.expiresAt} between current_date and current_date + ${Number(filter)}::integer`;
}

function lotSum(filter: NonNullable<InventoryLotsQuery["expiry"]>) {
  return sql<number>`coalesce(sum(${inventoryLots.remainingQuantity}) filter (where ${lotExpiry(filter)}),0)`.mapWith(
    Number,
  );
}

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
      if (query.search) conditions.push(productSearch(query.search));
      if (query.stock === "empty")
        conditions.push(eq(inventoryLevels.onHand, 0));
      if (query.stock === "low")
        conditions.push(
          lt(inventoryLevels.onHand, inventoryLevels.safetyStock),
        );
      const activeLots = and(
        eq(inventoryLots.accountId, auth.accountId),
        eq(inventoryLots.variantId, inventoryLevels.variantId),
        gt(inventoryLots.remainingQuantity, 0),
      );
      if (query.expiry)
        conditions.push(
          sql`exists (select 1 from ${inventoryLots} where ${activeLots} and ${lotExpiry(query.expiry)})`,
        );
      const expiring30 =
        sql<number>`(select ${lotSum("30")} from ${inventoryLots} where ${activeLots})`.mapWith(
          Number,
        );
      const sold =
        sql<number>`(select coalesce(sum(-${inventoryMovements.deltaOnHand}),0) from ${inventoryMovements} where ${inventoryMovements.accountId}=${auth.accountId} and ${inventoryMovements.variantId}=${inventoryLevels.variantId} and ${inventoryMovements.type}='DISPATCH' and ${inventoryMovements.createdAt} >= now() - interval '30 days')`.mapWith(
          Number,
        );
      const sortColumns = {
        productName: products.name,
        soldLast30Days: sold,
        onHand: inventoryLevels.onHand,
        reserved: inventoryLevels.reserved,
        safetyStock: inventoryLevels.safetyStock,
        expiring30,
      };
      const direction = query.direction === "desc" ? desc : asc;
      let offset = 0;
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

      if (query.sort && query.cursor) {
        if (!/^page-[0-9]{1,9}$/.test(query.cursor))
          throw new UnprocessableEntityError("Invalid sorted inventory cursor");
        offset = Number(query.cursor.slice(5));
      } else if (query.cursor) {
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
          sold,
          expiring30,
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
        .orderBy(
          query.sort
            ? direction(sortColumns[query.sort])
            : desc(inventoryLevels.updatedAt),
          desc(inventoryLevels.id),
        )
        .offset(offset)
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
        soldLast30Days: row.sold,
        expiring30: row.expiring30,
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
              ? query.sort
                ? `page-${offset + limit}`
                : encodeOrdersCursor(lastRow.level.updatedAt, lastRow.level.id)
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
            actorType: auth.actorType,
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
              actorType: auth.actorType,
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
      if (query.search) conditions.push(productSearch(query.search));
      if (query.from)
        conditions.push(
          sql`${inventoryMovements.createdAt} >= ${query.from}::date`,
        );
      if (query.to)
        conditions.push(
          sql`${inventoryMovements.createdAt} < ${query.to}::date + 1`,
        );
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
        orderStatus: row.orderStatus ?? undefined,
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

      if (query.search) conditions.push(productSearch(query.search));
      const totals = query.summary
        ? (
            await db
              .select({
                expired: lotSum("expired"),
                week: lotSum("7"),
                fortnight: lotSum("14"),
                month: lotSum("30"),
                undated: lotSum("undated"),
              })
              .from(inventoryLots)
              .innerJoin(
                productVariants,
                and(
                  eq(productVariants.id, inventoryLots.variantId),
                  eq(productVariants.accountId, inventoryLots.accountId),
                ),
              )
              .innerJoin(
                products,
                and(
                  eq(products.id, productVariants.productId),
                  eq(products.accountId, inventoryLots.accountId),
                ),
              )
              .where(and(...conditions))
          )[0]
        : undefined;
      if (query.expiry) conditions.push(lotExpiry(query.expiry));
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
          productName: products.name,
          variantName: productVariants.name,
          sku: productVariants.sku,
          daysLeft: sql<
            number | null
          >`${inventoryLots.expiresAt} - current_date`,
          lot: inventoryLots,
          deliveryId: deliveries.id,
          deliveryItemId: deliveryItems.id,
          deliveryNumber: deliveries.number,
        })
        .from(inventoryLots)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, inventoryLots.variantId),
            eq(productVariants.accountId, inventoryLots.accountId),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.id, productVariants.productId),
            eq(products.accountId, inventoryLots.accountId),
          ),
        )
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
        .offset(query.offset ?? 0)
        .limit(limit + 1);

      return {
        totals,
        hasMore: rows.length > limit,
        data: rows.slice(0, limit).map((row) => ({
          productName: row.productName,
          variantName: row.variantName,
          sku: row.sku,
          daysLeft: row.daysLeft,
          ...toInventoryLotDto(row.lot, {
            deliveryId: row.deliveryId ?? null,
            deliveryItemId: row.deliveryId
              ? (row.deliveryItemId ?? null)
              : null,
            deliveryNumber: row.deliveryNumber ?? null,
          }),
        })),
      };
    },

    async updateInventoryLot(
      auth: AuthContext,
      lotId: string,
      input: UpdateInventoryLotRequest,
    ): Promise<InventoryLot> {
      const { expiresAt, splitOff = [], additionalLots = [] } = input;
      const requested = [
        { id: lotId, expectedUpdatedAt: input.expectedUpdatedAt },
        ...additionalLots,
      ];
      const ids = requested.map((row) => row.id.toLowerCase());
      if (
        new Set(ids).size !== ids.length ||
        (splitOff.length && additionalLots.length) ||
        ((splitOff.length || additionalLots.length) && !input.expectedUpdatedAt)
      ) {
        throw new UnprocessableEntityError(
          "Select distinct lots for date changes or one versioned lot for splitting.",
        );
      }
      if (
        [expiresAt, ...splitOff.map((row) => row.expiresAt)].some(
          (date) => date !== null && !isValidIsoCalendarDate(date),
        )
      ) {
        throw new UnprocessableEntityError("Invalid calendar date.");
      }
      return db.transaction(async (tx) => {
        // Follow receipt editing lock order, then lock lots in stable order.
        const links = await tx
          .select({ item: deliveryItems, number: deliveries.number })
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
              inArray(deliveryItems.lotId, ids),
            ),
          )
          .orderBy(asc(deliveries.id))
          .for("update", { of: deliveries });
        const scope = and(
          eq(inventoryLots.accountId, auth.accountId),
          inArray(inventoryLots.id, ids),
        );
        const locked = await tx
          .select()
          .from(inventoryLots)
          .where(scope)
          .orderBy(asc(inventoryLots.id))
          .for("update");
        if (locked.length !== ids.length)
          throw new NotFoundError("Inventory lot not found.");
        for (const [index, id] of ids.entries()) {
          const row = locked.find((lot) => lot.id === id);
          const expected = requested[index]?.expectedUpdatedAt;
          if (
            !row ||
            (expected &&
              (row.remainingQuantity === 0 ||
                row.updatedAt.getTime() !== Date.parse(expected)))
          )
            throw new ConflictError("Stock lot changed. Refresh and retry.");
        }
        const original = locked.find((row) => row.id === lotId.toLowerCase());
        if (!original) throw new NotFoundError("Inventory lot not found.");
        const moved = splitOff.reduce((sum, row) => sum + row.quantity, 0);
        if (moved && moved >= original.remainingQuantity)
          throw new UnprocessableEntityError(
            "Keep at least one unit in the original lot.",
          );
        const now = new Date(
          Math.max(
            Date.now(),
            ...locked.map((row) => row.updatedAt.getTime() + 1),
          ),
        );
        const changed = await tx
          .update(inventoryLots)
          .set({
            expiresAt,
            updatedAt: now,
            ...(moved
              ? {
                  initialQuantity: original.initialQuantity - moved,
                  remainingQuantity: original.remainingQuantity - moved,
                }
              : {}),
          })
          .where(scope)
          .returning();
        const updated = changed.find((row) => row.id === original.id);
        if (!updated) throw new ConflictError("Stock lot changed.");
        const link = links.find((row) => row.item.lotId === original.id);
        if (links.length) {
          if (moved && link && link.item.quantity !== original.initialQuantity)
            throw new ConflictError("Receipt and lot quantities differ.");
          await tx
            .update(deliveryItems)
            .set({
              expiresAt,
              updatedAt: now,
              ...(moved ? { quantity: original.initialQuantity - moved } : {}),
            })
            .where(
              and(
                eq(deliveryItems.accountId, auth.accountId),
                inArray(
                  deliveryItems.id,
                  links.map((row) => row.item.id),
                ),
              ),
            );
          await tx
            .update(deliveries)
            .set({ updatedAt: now })
            .where(
              and(
                eq(deliveries.accountId, auth.accountId),
                inArray(
                  deliveries.id,
                  links.map((row) => row.item.deliveryId),
                ),
              ),
            );
        }
        // Already consumed units stay on the original line. No stock movement is created.
        for (const part of splitOff) {
          const [created] = await tx
            .insert(inventoryLots)
            .values({
              accountId: auth.accountId,
              variantId: original.variantId,
              sourceMovementId: original.sourceMovementId,
              receivedAt: original.receivedAt,
              expiresAt: part.expiresAt,
              initialQuantity: part.quantity,
              remainingQuantity: part.quantity,
              updatedAt: now,
            })
            .returning();
          if (!created) throw new Error("Missing split lot.");
          if (link) {
            const item = link.item;
            await tx.insert(deliveryItems).values({
              accountId: auth.accountId,
              deliveryId: item.deliveryId,
              deliveryOrderItemId: item.deliveryOrderItemId,
              variantId: item.variantId,
              lotId: created.id,
              quantity: part.quantity,
              expiresAt: part.expiresAt,
              unitPurchasePriceGross: item.unitPurchasePriceGross,
              currency: item.currency,
              sortOrder: item.sortOrder,
              updatedAt: now,
            });
          }
        }
        return toInventoryLotDto(updated, {
          deliveryId: link?.item.deliveryId ?? null,
          deliveryItemId: link?.item.id ?? null,
          deliveryNumber: link?.number ?? null,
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
