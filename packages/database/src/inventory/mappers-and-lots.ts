import { and, asc, eq, gt, gte, isNull, or, sql } from "drizzle-orm";
import {
  computeSellableStock,
  computeUnreservedStock,
  InventoryMovementType,
  InventoryReferenceType,
  type InventoryLevel,
  type InventoryLot,
  type InventoryMovement,
} from "@openbase/contracts";
import {
  inventoryLots,
  type inventoryLevels,
  type inventoryMovements,
} from "../schema/inventory";
import type { productVariants } from "../schema/products";
import type { DbExecutor } from "./types";

export function toInventoryLevelDto(params: {
  level: typeof inventoryLevels.$inferSelect;
  variant: typeof productVariants.$inferSelect;
  productName: string;
  aggregateRevision: number;
}): InventoryLevel {
  const { level, variant, productName, aggregateRevision } = params;
  return {
    id: level.id,
    accountId: level.accountId,
    variantId: level.variantId,
    productId: variant.productId,
    productName,
    variantName: variant.name,
    sku: variant.sku,
    ean: variant.ean,
    onHand: level.onHand,
    reserved: level.reserved,
    unreserved: computeUnreservedStock(level.onHand, level.reserved),
    safetyStock: level.safetyStock,
    minStockAlert: level.minStockAlert ?? null,
    sellable: computeSellableStock(
      level.onHand,
      level.reserved,
      level.safetyStock,
    ),
    stockVersion: level.stockVersion,
    aggregateRevision,
    updatedAt: level.updatedAt.toISOString(),
  };
}

const MOVEMENT_TYPE_BY_VALUE: Readonly<
  Record<
    (typeof inventoryMovements.$inferSelect)["type"],
    InventoryMovementType
  >
> = {
  ADJUSTMENT: InventoryMovementType.ADJUSTMENT,
  RECEIPT: InventoryMovementType.RECEIPT,
  OPENING_BALANCE: InventoryMovementType.OPENING_BALANCE,
  RESERVATION: InventoryMovementType.RESERVATION,
  RELEASE: InventoryMovementType.RELEASE,
  DISPATCH: InventoryMovementType.DISPATCH,
  RETURN: InventoryMovementType.RETURN,
};

const REFERENCE_TYPE_BY_VALUE: Readonly<
  Record<
    (typeof inventoryMovements.$inferSelect)["referenceType"],
    InventoryReferenceType
  >
> = {
  ORDER: InventoryReferenceType.ORDER,
  MANUAL: InventoryReferenceType.MANUAL,
  IMPORT: InventoryReferenceType.IMPORT,
  DELIVERY: InventoryReferenceType.DELIVERY,
};

export function toInventoryMovementDto(
  row: typeof inventoryMovements.$inferSelect,
  sku?: string,
): InventoryMovement {
  return {
    id: row.id,
    accountId: row.accountId,
    variantId: row.variantId,
    sku,
    type: MOVEMENT_TYPE_BY_VALUE[row.type],
    deltaOnHand: row.deltaOnHand,
    deltaReserved: row.deltaReserved,
    resultingOnHand: row.resultingOnHand,
    resultingReserved: row.resultingReserved,
    resultingStockVersion: row.resultingStockVersion,
    resultingAggregateRevision: row.resultingAggregateRevision,
    expiresAt: row.expiresAt ?? null,
    reason: row.reason,
    referenceType: REFERENCE_TYPE_BY_VALUE[row.referenceType],
    referenceId: row.referenceId,
    actorId: row.actorId,
    actorType: row.actorType,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toInventoryLotDto(
  row: typeof inventoryLots.$inferSelect,
  deliveryMeta?: {
    deliveryId?: string | null;
    deliveryItemId?: string | null;
    deliveryNumber?: string | null;
  },
): InventoryLot {
  return {
    id: row.id,
    accountId: row.accountId,
    variantId: row.variantId,
    sourceMovementId: row.sourceMovementId,
    ...(deliveryMeta?.deliveryId !== undefined
      ? { deliveryId: deliveryMeta.deliveryId }
      : {}),
    ...(deliveryMeta?.deliveryItemId !== undefined
      ? { deliveryItemId: deliveryMeta.deliveryItemId }
      : {}),
    ...(deliveryMeta?.deliveryNumber !== undefined
      ? { deliveryNumber: deliveryMeta.deliveryNumber }
      : {}),
    isInherited: row.sourceMovementId === null,
    receivedAt: row.receivedAt.toISOString(),
    expiresAt: row.expiresAt ?? null,
    initialQuantity: row.initialQuantity,
    remainingQuantity: row.remainingQuantity,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Persists a new virtual delivery lot for a positive physical `onHand` change.
 * Runs inside the caller's inventory transaction so any write error rolls back
 * the entire stock mutation atomically.
 */
export async function createInventoryLotInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    variantId: string;
    sourceMovementId: string | null;
    receivedAt: Date;
    expiresAt: string | null;
    quantity: number;
    now: Date;
  },
): Promise<typeof inventoryLots.$inferSelect> {
  const [lot] = await tx
    .insert(inventoryLots)
    .values({
      accountId: params.accountId,
      variantId: params.variantId,
      sourceMovementId: params.sourceMovementId,
      receivedAt: params.receivedAt,
      expiresAt: params.expiresAt,
      initialQuantity: params.quantity,
      remainingQuantity: params.quantity,
      createdAt: params.now,
      updatedAt: params.now,
    })
    .returning();

  if (!lot) {
    throw new Error("Failed to persist inventory lot.");
  }
  return lot;
}

export function toUtcIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Compares two inventory lots in deterministic FEFO order:
 * 1. Dated lots first (`expires_at ASC`, NULLS LAST)
 * 2. Oldest delivery first (`received_at ASC`)
 * 3. UUIDv7 primary key tie-breaker (`id ASC`)
 */
export function compareInventoryLotsFefo(
  a: Pick<typeof inventoryLots.$inferSelect, "expiresAt" | "receivedAt" | "id">,
  b: Pick<typeof inventoryLots.$inferSelect, "expiresAt" | "receivedAt" | "id">,
): number {
  if (a.expiresAt !== null && b.expiresAt !== null) {
    if (a.expiresAt !== b.expiresAt) {
      return a.expiresAt < b.expiresAt ? -1 : 1;
    }
  } else if (a.expiresAt !== null) {
    return -1;
  } else if (b.expiresAt !== null) {
    return 1;
  }

  const receivedDiff = a.receivedAt.getTime() - b.receivedAt.getTime();
  if (receivedDiff !== 0) {
    return receivedDiff;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Deducts `quantity` from active virtual delivery lots in deterministic FEFO
 * order (`expires_at ASC NULLS LAST, received_at ASC, id ASC`) with `FOR UPDATE`
 * row locks inside the caller's transaction.
 */
export async function deductInventoryLotsFefoInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    variantId: string;
    quantity: number;
    now: Date;
    includeExpired: boolean;
  },
): Promise<{ deducted: number; shortfall: number }> {
  if (params.quantity <= 0) {
    return { deducted: 0, shortfall: 0 };
  }

  const todayIso = toUtcIsoDate(params.now);
  const eligibilityConditions = [
    eq(inventoryLots.accountId, params.accountId),
    eq(inventoryLots.variantId, params.variantId),
    gt(inventoryLots.remainingQuantity, 0),
  ];

  if (!params.includeExpired) {
    const nonExpiredPredicate = or(
      isNull(inventoryLots.expiresAt),
      gte(inventoryLots.expiresAt, todayIso),
    );
    if (nonExpiredPredicate) {
      eligibilityConditions.push(nonExpiredPredicate);
    }
  }

  const activeLots = await tx
    .select()
    .from(inventoryLots)
    .where(and(...eligibilityConditions))
    .orderBy(
      sql`${inventoryLots.expiresAt} ASC NULLS LAST`,
      asc(inventoryLots.receivedAt),
      asc(inventoryLots.id),
    )
    .for("update");

  const eligibleLots = activeLots
    .filter(
      (lot) =>
        lot.remainingQuantity > 0 &&
        (params.includeExpired ||
          lot.expiresAt === null ||
          lot.expiresAt >= todayIso),
    )
    .sort(compareInventoryLotsFefo);

  let remainingToDeduct = params.quantity;
  let deducted = 0;

  for (const lot of eligibleLots) {
    if (remainingToDeduct <= 0) {
      break;
    }
    const take = Math.min(remainingToDeduct, lot.remainingQuantity);
    if (take <= 0) {
      continue;
    }

    await tx
      .update(inventoryLots)
      .set({
        remainingQuantity: lot.remainingQuantity - take,
        updatedAt: params.now,
      })
      .where(
        and(
          eq(inventoryLots.accountId, params.accountId),
          eq(inventoryLots.id, lot.id),
        ),
      );

    deducted += take;
    remainingToDeduct -= take;
  }

  return { deducted, shortfall: remainingToDeduct };
}
