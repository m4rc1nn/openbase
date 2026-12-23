import { createHash } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  computeSellableStock,
  computeUnreservedStock,
  InventoryMovementType,
  InventoryReferenceType,
  isValidIsoCalendarDate,
  OUTBOX_WORKFLOW_MAP,
  type InventoryLevel,
  type InventoryLot,
  type InventoryMovement,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
import type { DbClient } from "../client";
import { integrations } from "../schema/integrations";
import {
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  inventoryReservations,
  variantInventoryRevisions,
} from "../schema/inventory";
import { productListings } from "../schema/product-listings";
import { productVariants } from "../schema/products";

export type DbExecutor = Pick<
  DbClient,
  "select" | "insert" | "update" | "delete" | "execute"
>;

export type InventoryDomainErrorCode =
  | "VARIANT_NOT_FOUND"
  | "STOCK_VERSION_CONFLICT"
  | "INSUFFICIENT_PHYSICAL_STOCK"
  | "NEGATIVE_ON_HAND"
  | "INVALID_ADJUSTMENT_DELTA"
  | "INVALID_EXPIRY_DATE"
  | "IDEMPOTENCY_KEY_REUSED"
  | "BUNDLE_STOCK_IS_COMPUTED"
  | "LOT_NOT_FOUND"
  | "INSUFFICIENT_LOT_STOCK";

export class InventoryDomainError extends Error {
  readonly code: InventoryDomainErrorCode;

  constructor(code: InventoryDomainErrorCode, message: string) {
    super(message);
    this.name = "InventoryDomainError";
    this.code = code;
  }
}

export interface InventoryOrderLineInput {
  orderItemId: string;
  sku: string;
  ean?: string | null;
  externalOfferId?: string | null;
  quantity: number;
}

export interface OrderInventoryWarning {
  type:
    | "AMBIGUOUS_EAN"
    | "AMBIGUOUS_SKU"
    | "INVALID_OFFER_LINK"
    | "UNMATCHED_SKU"
    | "INSUFFICIENT_STOCK";
  orderItemId: string;
  sku: string;
  ean?: string | null;
  externalOfferId?: string | null;
  variantId?: string;
  requestedQuantity: number;
  shortageQuantity?: number;
  message: string;
}

export function hashStockAdjustmentRequest(
  input: StockAdjustmentRequest,
): string {
  const canonical =
    input.mode === "SET"
      ? {
          mode: input.mode,
          variantId: input.variantId,
          quantity: input.quantity,
          expectedStockVersion: input.expectedStockVersion,
          safetyStock: input.safetyStock ?? null,
          expiresAt: input.expiresAt ?? null,
          reason: input.reason,
        }
      : {
          mode: input.mode,
          variantId: input.variantId,
          movementType: input.movementType,
          delta: input.delta,
          lotId: input.lotId ?? null,
          ...(input.expiredOnly
            ? {
                expiredOnly: true,
                expectedLotUpdatedAt: input.expectedLotUpdatedAt,
              }
            : {}),
          expiresAt: input.expiresAt ?? null,
          reason: input.reason,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export async function incrementVariantRevisionAndEnqueueSyncInTx(
  tx: DbExecutor,
  accountId: string,
  variantId: string,
  options: { skipOutboxSync?: boolean; propagateToBundles?: boolean } = {},
): Promise<number> {
  await tx
    .insert(variantInventoryRevisions)
    .values({
      accountId,
      variantId,
      revision: 0,
    })
    .onConflictDoNothing();

  const [updatedRev] = await tx
    .update(variantInventoryRevisions)
    .set({
      revision: sql`${variantInventoryRevisions.revision} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        eq(variantInventoryRevisions.variantId, variantId),
      ),
    )
    .returning({ revision: variantInventoryRevisions.revision });

  const newRevision = updatedRev?.revision ?? 1;

  if (!options.skipOutboxSync) {
    await enqueueListingInventorySyncsForVariantInTx(
      tx,
      accountId,
      variantId,
      newRevision,
    );
    if (options.propagateToBundles !== false) {
      const { enqueueParentBundleSyncsInTx } = await import("./bundles");
      await enqueueParentBundleSyncsInTx(tx, accountId, variantId);
    }
  }

  return newRevision;
}

export async function enqueueListingInventorySyncsForVariantInTx(
  tx: DbExecutor,
  accountId: string,
  variantId: string,
  revision: number,
): Promise<number> {
  const activeListings = await tx
    .select({
      listingId: productListings.id,
      integrationId: productListings.integrationId,
    })
    .from(productListings)
    .innerJoin(
      integrations,
      and(
        eq(integrations.id, productListings.integrationId),
        eq(integrations.accountId, productListings.accountId),
      ),
    )
    .where(
      and(
        eq(productListings.accountId, accountId),
        eq(productListings.variantId, variantId),
        eq(productListings.syncStockEnabled, true),
        eq(integrations.type, "MARKETPLACE"),
        eq(integrations.status, "ACTIVE"),
      ),
    );

  if (activeListings.length === 0) {
    return 0;
  }

  for (const listing of activeListings) {
    await tx
      .update(productListings)
      .set({
        requestedVersion: sql`GREATEST(${productListings.requestedVersion}, ${revision})`,
      })
      .where(eq(productListings.id, listing.listingId));
  }

  const outboxRows = activeListings.map((listing) => ({
    accountId,
    eventType: OUTBOX_WORKFLOW_MAP.syncInventoryWorkflow,
    aggregateType: "product_listing",
    aggregateId: listing.listingId,
    payload: {
      integrationId: listing.integrationId,
      listingId: listing.listingId,
      variantId,
      requestedRevision: revision,
    },
    deduplicationKey: `inventory-sync:${listing.listingId}:${revision}`,
  }));

  const { outboxEvents } = await import("../schema/outbox-events");
  await tx.insert(outboxEvents).values(outboxRows).onConflictDoNothing();

  return activeListings.length;
}

function toInventoryLevelDto(params: {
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
    soldLast30Days: 0,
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

function toInventoryMovementDto(
  row: typeof inventoryMovements.$inferSelect,
  sku?: string,
): InventoryMovement {
  return {
    id: row.id,
    accountId: row.accountId,
    variantId: row.variantId,
    sku,
    type: toMovementType(row.type),
    deltaOnHand: row.deltaOnHand,
    deltaReserved: row.deltaReserved,
    resultingOnHand: row.resultingOnHand,
    resultingReserved: row.resultingReserved,
    resultingStockVersion: row.resultingStockVersion,
    resultingAggregateRevision: row.resultingAggregateRevision,
    expiresAt: row.expiresAt ?? null,
    reason: row.reason,
    referenceType: toReferenceType(row.referenceType),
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

function toUtcIsoDate(date: Date): string {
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
 *
 * Expiry policy:
 * - `includeExpired: false` (customer order `DISPATCH`): excludes already-expired
 *   lots (`expires_at < today` UTC) completely so expired stock is never consumed
 *   by customer sales. Deducts soonest-expiring valid lots (`expires_at >= today`)
 *   first, then undated lots (`expires_at IS NULL`) oldest-received first.
 * - `includeExpired: true` (manual stock reductions: `DELTA < 0` / `SET` lower):
 *   includes already-expired lots so operators clear expired stock first,
 *   followed by soonest-expiring valid lots, then undated lots oldest-received first.
 *
 * Reconciliation invariant:
 * - `inventory_levels` remains the authoritative stock source of truth.
 * - If eligible lots hold fewer units than `quantity` (e.g., historical drift or
 *   when only expired lots remain on `DISPATCH`), all eligible lots are zeroed
 *   cleanly (`shortfall > 0`) without blocking the operation or inventing lots.
 * - Database or constraint write errors are NEVER swallowed and roll back the
 *   entire enclosing transaction.
 */
export async function deductInventoryLotsFefoInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    variantId: string;
    quantity: number;
    now: Date;
    includeExpired: boolean;
    lotId?: string;
    expiredOnly?: boolean;
    expectedLotUpdatedAt?: string;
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
  if (params.lotId) {
    eligibilityConditions.push(eq(inventoryLots.id, params.lotId));
  }

  if (params.expiredOnly) {
    eligibilityConditions.push(sql`${inventoryLots.expiresAt} < current_date`);
  }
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

  if (params.lotId && eligibleLots.length === 0) {
    throw new InventoryDomainError(
      "LOT_NOT_FOUND",
      "The selected stock batch is no longer available.",
    );
  }
  const selectedQuantity = eligibleLots.reduce(
    (total, lot) => total + lot.remainingQuantity,
    0,
  );
  if (
    params.expiredOnly &&
    (selectedQuantity !== params.quantity ||
      !params.expectedLotUpdatedAt ||
      eligibleLots[0]?.updatedAt.getTime() !==
        Date.parse(params.expectedLotUpdatedAt))
  ) {
    throw new InventoryDomainError(
      "STOCK_VERSION_CONFLICT",
      "The expired lot changed. Refresh stock before disposal.",
    );
  }
  if (params.lotId && selectedQuantity < params.quantity) {
    throw new InventoryDomainError(
      "INSUFFICIENT_LOT_STOCK",
      "The selected stock batch does not contain enough units.",
    );
  }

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

export async function applyStockAdjustmentInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    actorId: string;
    actorType: string;
    idempotencyKey?: string;
    referenceType?: InventoryReferenceType;
    referenceId?: string | null;
    skipOutboxSync?: boolean;
    movementTypeOverride?: InventoryMovementType;
    input: StockAdjustmentRequest;
  },
): Promise<{
  level: InventoryLevel;
  movement: InventoryMovement;
  replayed: boolean;
}> {
  const { accountId, actorId, actorType, idempotencyKey, input } = params;
  const normalizedExpiresAt = input.expiresAt ?? null;
  if (
    normalizedExpiresAt !== null &&
    !isValidIsoCalendarDate(normalizedExpiresAt)
  ) {
    throw new InventoryDomainError(
      "INVALID_EXPIRY_DATE",
      `Invalid expiry date '${normalizedExpiresAt}'. Expected a valid YYYY-MM-DD calendar date.`,
    );
  }

  const requestHash = idempotencyKey
    ? hashStockAdjustmentRequest(input)
    : undefined;

  if (input.mode === "DELTA") {
    if (input.delta === 0) {
      throw new InventoryDomainError(
        "INVALID_ADJUSTMENT_DELTA",
        "Stock adjustment delta must be non-zero.",
      );
    }
    if (
      (input.movementType === InventoryMovementType.RECEIPT ||
        input.movementType === InventoryMovementType.RETURN) &&
      input.delta <= 0
    ) {
      throw new InventoryDomainError(
        "INVALID_ADJUSTMENT_DELTA",
        `${input.movementType} adjustments require a positive delta.`,
      );
    }
  }

  const { products } = await import("../schema/products");
  const [variantRow] = await tx
    .select({
      variant: productVariants,
      productName: products.name,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.id, productVariants.productId),
        eq(products.accountId, productVariants.accountId),
      ),
    )
    .where(
      and(
        eq(productVariants.accountId, accountId),
        eq(productVariants.id, input.variantId),
        isNull(productVariants.deletedAt),
      ),
    )
    .limit(1);

  if (!variantRow) {
    throw new InventoryDomainError(
      "VARIANT_NOT_FOUND",
      `Product variant '${input.variantId}' not found.`,
    );
  }

  if (variantRow.variant.kind === "BUNDLE") {
    throw new InventoryDomainError(
      "BUNDLE_STOCK_IS_COMPUTED",
      `Variant '${variantRow.variant.sku}' is a set. Stock is calculated from its components and cannot be adjusted directly.`,
    );
  }

  // Conflict-safe level & revision initialization before locking
  await tx
    .insert(variantInventoryRevisions)
    .values({
      accountId,
      variantId: input.variantId,
      revision: 0,
    })
    .onConflictDoNothing();

  await tx
    .insert(inventoryLevels)
    .values({
      accountId,
      variantId: input.variantId,
      onHand: 0,
      reserved: 0,
      safetyStock: 0,
      stockVersion: 0,
    })
    .onConflictDoNothing();

  // Lock revision and level rows
  await tx.execute(sql`
    SELECT 1 FROM variant_inventory_revisions
    WHERE account_id = ${accountId} AND variant_id = ${input.variantId}
    FOR UPDATE
  `);

  const lockedLevels = await tx
    .select()
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        eq(inventoryLevels.variantId, input.variantId),
      ),
    )
    .for("update");

  const level = lockedLevels[0];
  if (!level) {
    throw new Error("Failed to lock inventory level row.");
  }

  // Re-check idempotency key after acquiring the row lock to prevent concurrent duplicates
  if (idempotencyKey) {
    const [existingMovement] = await tx
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.accountId, accountId),
          eq(inventoryMovements.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existingMovement) {
      if (existingMovement.requestHash !== requestHash) {
        throw new InventoryDomainError(
          "IDEMPOTENCY_KEY_REUSED",
          "Idempotency-Key was already used with a different adjustment payload.",
        );
      }
      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, input.variantId),
          ),
        )
        .limit(1);

      return {
        level: toInventoryLevelDto({
          level,
          variant: variantRow.variant,
          productName: variantRow.productName,
          aggregateRevision: revRow?.revision ?? 0,
        }),
        movement: toInventoryMovementDto(
          existingMovement,
          variantRow.variant.sku,
        ),
        replayed: true,
      };
    }
  }

  let deltaOnHand: number;
  let newSafetyStock = level.safetyStock;
  let movementType: InventoryMovementType = InventoryMovementType.ADJUSTMENT;

  if (input.mode === "SET") {
    if (level.stockVersion !== input.expectedStockVersion) {
      throw new InventoryDomainError(
        "STOCK_VERSION_CONFLICT",
        `Stale stockVersion: expected ${input.expectedStockVersion}, current ${level.stockVersion}.`,
      );
    }
    deltaOnHand = input.quantity - level.onHand;
    if (input.safetyStock !== undefined) {
      newSafetyStock = input.safetyStock;
    }
    if (params.movementTypeOverride) {
      movementType = params.movementTypeOverride;
    }
  } else {
    deltaOnHand = input.delta;
    movementType = params.movementTypeOverride ?? input.movementType;
  }

  if (
    input.mode === "DELTA" &&
    input.expiredOnly &&
    (!input.lotId || input.delta >= 0 || input.movementType !== "ADJUSTMENT")
  ) {
    throw new InventoryDomainError(
      "INVALID_ADJUSTMENT_DELTA",
      "Expired stock disposal requires a negative adjustment on a specific lot.",
    );
  }
  const newOnHand = level.onHand + deltaOnHand;
  if (newOnHand < 0) {
    throw new InventoryDomainError(
      "NEGATIVE_ON_HAND",
      `Adjustment would result in negative physical stock (${newOnHand}).`,
    );
  }

  if (normalizedExpiresAt !== null && deltaOnHand <= 0) {
    throw new InventoryDomainError(
      "INVALID_EXPIRY_DATE",
      "Expiry date can only be specified when increasing physical stock (delta > 0).",
    );
  }

  const newStockVersion = level.stockVersion + 1;
  const now = new Date();

  const [updatedLevel] = await tx
    .update(inventoryLevels)
    .set({
      onHand: newOnHand,
      safetyStock: newSafetyStock,
      stockVersion: newStockVersion,
      updatedAt: now,
    })
    .where(eq(inventoryLevels.id, level.id))
    .returning();

  const newRevision = await incrementVariantRevisionAndEnqueueSyncInTx(
    tx,
    accountId,
    input.variantId,
    { skipOutboxSync: params.skipOutboxSync },
  );

  const [movement] = await tx
    .insert(inventoryMovements)
    .values({
      accountId,
      variantId: input.variantId,
      type: movementType,
      deltaOnHand,
      deltaReserved: 0,
      resultingOnHand: newOnHand,
      resultingReserved: level.reserved,
      resultingStockVersion: newStockVersion,
      resultingAggregateRevision: newRevision,
      expiresAt: deltaOnHand > 0 ? normalizedExpiresAt : null,
      reason: input.reason,
      referenceType: params.referenceType ?? InventoryReferenceType.MANUAL,
      referenceId: params.referenceId ?? null,
      idempotencyKey: idempotencyKey ?? null,
      requestHash: requestHash ?? null,
      actorId,
      actorType,
    })
    .returning();

  if (!updatedLevel || !movement) {
    throw new Error("Failed to persist inventory adjustment.");
  }

  if (deltaOnHand > 0) {
    await createInventoryLotInTx(tx, {
      accountId,
      variantId: input.variantId,
      sourceMovementId: movement.id,
      receivedAt: movement.createdAt,
      expiresAt: normalizedExpiresAt,
      quantity: deltaOnHand,
      now,
    });
  } else if (deltaOnHand < 0) {
    await deductInventoryLotsFefoInTx(tx, {
      accountId,
      variantId: input.variantId,
      quantity: Math.abs(deltaOnHand),
      now,
      includeExpired: true,
      lotId: input.mode === "DELTA" ? input.lotId : undefined,
      expiredOnly: input.mode === "DELTA" && input.expiredOnly,
      expectedLotUpdatedAt:
        input.mode === "DELTA" ? input.expectedLotUpdatedAt : undefined,
    });
  }

  return {
    level: toInventoryLevelDto({
      level: updatedLevel,
      variant: variantRow.variant,
      productName: variantRow.productName,
      aggregateRevision: newRevision,
    }),
    movement: toInventoryMovementDto(movement, variantRow.variant.sku),
    replayed: false,
  };
}

export async function reserveOrderInventoryInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    integrationId?: string;
    orderId: string;
    items: readonly InventoryOrderLineInput[];
    actorId: string;
    actorType: string;
  },
): Promise<{ warnings: OrderInventoryWarning[] }> {
  const { accountId, integrationId, orderId, items, actorId, actorType } =
    params;
  const warnings: OrderInventoryWarning[] = [];

  if (items.length === 0) {
    return { warnings };
  }

  const matchedItems: Array<{
    item: InventoryOrderLineInput;
    variantId: string;
  }> = [];

  for (const item of items) {
    // 1. Highest priority: exact (integrationId, externalOfferId) in product_listings
    if (integrationId && item.externalOfferId) {
      const listingMatches = await tx
        .select({
          variantId: productListings.variantId,
          variantDeletedAt: productVariants.deletedAt,
        })
        .from(productListings)
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.id, productListings.variantId),
            eq(productVariants.accountId, productListings.accountId),
          ),
        )
        .where(
          and(
            eq(productListings.accountId, accountId),
            eq(productListings.integrationId, integrationId),
            eq(productListings.externalOfferId, item.externalOfferId),
          ),
        )
        .limit(2);

      if (listingMatches.length === 1 && listingMatches[0]) {
        if (listingMatches[0].variantDeletedAt !== null) {
          warnings.push({
            type: "INVALID_OFFER_LINK",
            orderItemId: item.orderItemId,
            sku: item.sku,
            ean: item.ean,
            externalOfferId: item.externalOfferId,
            variantId: listingMatches[0].variantId,
            requestedQuantity: item.quantity,
            message: `Offer '${item.externalOfferId}' is linked to a deleted variant; reservation skipped.`,
          });
          continue;
        }
        matchedItems.push({ item, variantId: listingMatches[0].variantId });
        continue;
      }

      if (listingMatches.length > 1) {
        warnings.push({
          type: "INVALID_OFFER_LINK",
          orderItemId: item.orderItemId,
          sku: item.sku,
          ean: item.ean,
          externalOfferId: item.externalOfferId,
          requestedQuantity: item.quantity,
          message: `Offer '${item.externalOfferId}' has ambiguous listing links; reservation skipped.`,
        });
        continue;
      }
    }

    // 2. Unambiguous SKU match
    const skuMatches = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.accountId, accountId),
          eq(productVariants.sku, item.sku),
          isNull(productVariants.deletedAt),
        ),
      )
      .limit(2);

    if (skuMatches.length === 1 && skuMatches[0]) {
      matchedItems.push({ item, variantId: skuMatches[0].id });
      continue;
    }

    if (skuMatches.length > 1) {
      warnings.push({
        type: "AMBIGUOUS_SKU",
        orderItemId: item.orderItemId,
        sku: item.sku,
        ean: item.ean,
        externalOfferId: item.externalOfferId,
        requestedQuantity: item.quantity,
        message: `Multiple variants match SKU '${item.sku}'; reservation skipped.`,
      });
      continue;
    }

    // 3. Unambiguous EAN match
    if (item.ean) {
      const eanMatches = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.accountId, accountId),
            eq(productVariants.ean, item.ean),
            isNull(productVariants.deletedAt),
          ),
        )
        .limit(2);

      if (eanMatches.length === 1 && eanMatches[0]) {
        matchedItems.push({ item, variantId: eanMatches[0].id });
        continue;
      }

      if (eanMatches.length > 1) {
        warnings.push({
          type: "AMBIGUOUS_EAN",
          orderItemId: item.orderItemId,
          sku: item.sku,
          ean: item.ean,
          externalOfferId: item.externalOfferId,
          requestedQuantity: item.quantity,
          message: `Multiple variants match EAN '${item.ean}'; reservation skipped.`,
        });
        continue;
      }
    }

    warnings.push({
      type: "UNMATCHED_SKU",
      orderItemId: item.orderItemId,
      sku: item.sku,
      ean: item.ean,
      externalOfferId: item.externalOfferId,
      requestedQuantity: item.quantity,
      message: `No catalog variant found for SKU '${item.sku}'.`,
    });
  }

  if (matchedItems.length === 0) {
    return { warnings };
  }

  const { expandMatchedOrderItemsForBundlesInTx } = await import("./bundles");
  const expanded = await expandMatchedOrderItemsForBundlesInTx(tx, {
    accountId,
    orderId,
    matchedItems,
  });
  warnings.push(...expanded.warnings);

  const reservationTargets = expanded.targets;
  if (reservationTargets.length === 0) {
    return { warnings };
  }

  const targetVariantIds = [
    ...new Set(reservationTargets.map((m) => m.variantId)),
  ].sort();

  // Lock reservations FIRST in deterministic order (matching releaseOrderInventoryInTx
  // and fulfillOrderInventoryInTx) to prevent AB-BA deadlocks across concurrent order updates.
  const matchedOrderItemIds = [
    ...new Set(reservationTargets.map((m) => m.item.orderItemId)),
  ].sort();
  const lockedReservations = await tx
    .select()
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.accountId, accountId),
        inArray(inventoryReservations.orderItemId, matchedOrderItemIds),
        eq(inventoryReservations.status, "ACTIVE"),
      ),
    )
    .orderBy(
      asc(inventoryReservations.variantId),
      asc(inventoryReservations.id),
    )
    .for("update");

  const targetKeys = new Set(
    reservationTargets.map((m) => `${m.item.orderItemId}:${m.variantId}`),
  );
  const obsoleteReservations = lockedReservations.filter(
    (row) => !targetKeys.has(`${row.orderItemId}:${row.variantId}`),
  );

  const uniqueVariantIds = [
    ...new Set([
      ...targetVariantIds,
      ...obsoleteReservations.map((row) => row.variantId),
    ]),
  ].sort();

  // Ensure level & revision exist for every target variant
  for (const variantId of targetVariantIds) {
    await tx
      .insert(variantInventoryRevisions)
      .values({ accountId, variantId, revision: 0 })
      .onConflictDoNothing();

    await tx
      .insert(inventoryLevels)
      .values({
        accountId,
        variantId,
        onHand: 0,
        reserved: 0,
        safetyStock: 0,
        stockVersion: 0,
      })
      .onConflictDoNothing();
  }

  const reservationsByOrderItemVariant = new Map<
    string,
    Array<typeof inventoryReservations.$inferSelect>
  >();
  for (const row of lockedReservations) {
    const key = `${row.orderItemId}:${row.variantId}`;
    const list = reservationsByOrderItemVariant.get(key) ?? [];
    list.push(row);
    reservationsByOrderItemVariant.set(key, list);
  }

  // Lock revisions in deterministic variant order
  await tx
    .select()
    .from(variantInventoryRevisions)
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        inArray(variantInventoryRevisions.variantId, uniqueVariantIds),
      ),
    )
    .orderBy(asc(variantInventoryRevisions.variantId))
    .for("update");

  // Lock levels in deterministic variantId order
  const lockedLevels = await tx
    .select()
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        inArray(inventoryLevels.variantId, uniqueVariantIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId))
    .for("update");

  const levelMap = new Map<string, typeof inventoryLevels.$inferSelect>();
  for (const lvl of lockedLevels) {
    levelMap.set(lvl.variantId, lvl);
  }

  const mutatedVariants = new Set<string>();
  const now = new Date();

  // Release any obsolete ACTIVE reservations whose (orderItemId, variantId)
  // is no longer part of the replacement target set (e.g. variant reassignment).
  for (const obsoleteRow of obsoleteReservations) {
    const lvl = levelMap.get(obsoleteRow.variantId);
    if (lvl) {
      const newReserved = Math.max(0, lvl.reserved - obsoleteRow.quantity);
      const newStockVersion = lvl.stockVersion + 1;

      const [updatedLvl] = await tx
        .update(inventoryLevels)
        .set({
          reserved: newReserved,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, lvl.id))
        .returning();

      if (updatedLvl) {
        levelMap.set(obsoleteRow.variantId, updatedLvl);
      }

      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, obsoleteRow.variantId),
          ),
        )
        .limit(1);

      await tx.insert(inventoryMovements).values({
        accountId,
        variantId: obsoleteRow.variantId,
        type: InventoryMovementType.RELEASE,
        deltaOnHand: 0,
        deltaReserved: -obsoleteRow.quantity,
        resultingOnHand: lvl.onHand,
        resultingReserved: newReserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision: (revRow?.revision ?? 0) + 1,
        reason: `Order item variant reassignment (${orderId})`,
        referenceType: InventoryReferenceType.ORDER,
        referenceId: orderId,
        actorId,
        actorType,
      });

      mutatedVariants.add(obsoleteRow.variantId);
    }

    await tx
      .update(inventoryReservations)
      .set({ status: "RELEASED", updatedAt: now })
      .where(eq(inventoryReservations.id, obsoleteRow.id));
  }

  for (const {
    item,
    variantId,
    targetQuantity,
    reasonSuffix,
  } of reservationTargets) {
    const existingRes =
      reservationsByOrderItemVariant.get(`${item.orderItemId}:${variantId}`) ??
      [];

    const currentReservedQty = existingRes.reduce(
      (sum, row) => sum + row.quantity,
      0,
    );

    if (currentReservedQty === targetQuantity) {
      continue;
    }

    const lvl = levelMap.get(variantId);
    if (!lvl) {
      continue;
    }

    if (currentReservedQty < targetQuantity) {
      const needed = targetQuantity - currentReservedQty;
      const sellable = computeSellableStock(
        lvl.onHand,
        lvl.reserved,
        lvl.safetyStock,
      );
      const shortage = Math.max(0, needed - sellable);

      if (shortage > 0) {
        warnings.push({
          type: "INSUFFICIENT_STOCK",
          orderItemId: item.orderItemId,
          sku: item.sku,
          variantId,
          requestedQuantity: targetQuantity,
          shortageQuantity: shortage,
          message: reasonSuffix
            ? `Insufficient sellable stock for component of ${reasonSuffix} (SKU '${item.sku}', shortage: ${shortage}).`
            : `Insufficient sellable stock for SKU '${item.sku}' (shortage: ${shortage}).`,
        });
      }

      const newReserved = lvl.reserved + needed;
      const newStockVersion = lvl.stockVersion + 1;

      const [updatedLvl] = await tx
        .update(inventoryLevels)
        .set({
          reserved: newReserved,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, lvl.id))
        .returning();

      if (updatedLvl) {
        levelMap.set(variantId, updatedLvl);
      }

      const activeRow = existingRes[0];
      if (activeRow) {
        await tx
          .update(inventoryReservations)
          .set({
            quantity: activeRow.quantity + needed,
            updatedAt: now,
          })
          .where(eq(inventoryReservations.id, activeRow.id));
      } else {
        await tx.insert(inventoryReservations).values({
          accountId,
          orderId,
          orderItemId: item.orderItemId,
          variantId,
          quantity: needed,
          status: "ACTIVE",
        });
      }

      mutatedVariants.add(variantId);

      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, variantId),
          ),
        )
        .limit(1);

      await tx.insert(inventoryMovements).values({
        accountId,
        variantId,
        type: InventoryMovementType.RESERVATION,
        deltaOnHand: 0,
        deltaReserved: needed,
        resultingOnHand: lvl.onHand,
        resultingReserved: newReserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision: (revRow?.revision ?? 0) + 1,
        reason: reasonSuffix
          ? `Order reservation (${orderId}, ${reasonSuffix})`
          : `Order reservation (${orderId})`,
        referenceType: InventoryReferenceType.ORDER,
        referenceId: orderId,
        actorId,
        actorType,
      });
    } else {
      const toRelease = currentReservedQty - targetQuantity;
      const newReserved = Math.max(0, lvl.reserved - toRelease);
      const newStockVersion = lvl.stockVersion + 1;

      const [updatedLvl] = await tx
        .update(inventoryLevels)
        .set({
          reserved: newReserved,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, lvl.id))
        .returning();

      if (updatedLvl) {
        levelMap.set(variantId, updatedLvl);
      }

      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, variantId),
          ),
        )
        .limit(1);

      await tx.insert(inventoryMovements).values({
        accountId,
        variantId,
        type: InventoryMovementType.RELEASE,
        deltaOnHand: 0,
        deltaReserved: -toRelease,
        resultingOnHand: lvl.onHand,
        resultingReserved: newReserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision: (revRow?.revision ?? 0) + 1,
        reason: `Order quantity reduction (${orderId})`,
        referenceType: InventoryReferenceType.ORDER,
        referenceId: orderId,
        actorId,
        actorType,
      });

      const activeRow = existingRes[0];
      if (activeRow) {
        if (targetQuantity <= 0) {
          await tx
            .update(inventoryReservations)
            .set({ status: "RELEASED", updatedAt: now })
            .where(eq(inventoryReservations.id, activeRow.id));
        } else {
          await tx
            .update(inventoryReservations)
            .set({ quantity: targetQuantity, updatedAt: now })
            .where(eq(inventoryReservations.id, activeRow.id));
        }
      }
      mutatedVariants.add(variantId);
    }
  }

  for (const variantId of [...mutatedVariants].sort()) {
    await incrementVariantRevisionAndEnqueueSyncInTx(tx, accountId, variantId);
  }

  return { warnings };
}

export async function releaseOrderInventoryInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    orderId: string;
    reason: string;
    actorId: string;
    actorType: string;
  },
): Promise<{ releasedCount: number }> {
  const { accountId, orderId, reason, actorId, actorType } = params;

  const activeReservations = await tx
    .select()
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.accountId, accountId),
        eq(inventoryReservations.orderId, orderId),
        eq(inventoryReservations.status, "ACTIVE"),
      ),
    )
    .orderBy(asc(inventoryReservations.variantId))
    .for("update");

  if (activeReservations.length === 0) {
    return { releasedCount: 0 };
  }

  const variantIds = [
    ...new Set(activeReservations.map((r) => r.variantId)),
  ].sort();

  await tx
    .select()
    .from(variantInventoryRevisions)
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        inArray(variantInventoryRevisions.variantId, variantIds),
      ),
    )
    .orderBy(asc(variantInventoryRevisions.variantId))
    .for("update");

  const lockedLevels = await tx
    .select()
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        inArray(inventoryLevels.variantId, variantIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId))
    .for("update");

  const levelMap = new Map(lockedLevels.map((l) => [l.variantId, l]));
  const now = new Date();
  const mutatedVariants = new Set<string>();

  for (const res of activeReservations) {
    const lvl = levelMap.get(res.variantId);
    if (lvl) {
      const newReserved = Math.max(0, lvl.reserved - res.quantity);
      const newStockVersion = lvl.stockVersion + 1;

      const [updatedLvl] = await tx
        .update(inventoryLevels)
        .set({
          reserved: newReserved,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, lvl.id))
        .returning();

      if (updatedLvl) {
        levelMap.set(res.variantId, updatedLvl);
      }

      const [revRow] = await tx
        .select({ revision: variantInventoryRevisions.revision })
        .from(variantInventoryRevisions)
        .where(
          and(
            eq(variantInventoryRevisions.accountId, accountId),
            eq(variantInventoryRevisions.variantId, res.variantId),
          ),
        )
        .limit(1);

      await tx.insert(inventoryMovements).values({
        accountId,
        variantId: res.variantId,
        type: InventoryMovementType.RELEASE,
        deltaOnHand: 0,
        deltaReserved: -res.quantity,
        resultingOnHand: lvl.onHand,
        resultingReserved: newReserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision: (revRow?.revision ?? 0) + 1,
        reason,
        referenceType: InventoryReferenceType.ORDER,
        referenceId: orderId,
        actorId,
        actorType,
      });

      mutatedVariants.add(res.variantId);
    }

    await tx
      .update(inventoryReservations)
      .set({ status: "RELEASED", updatedAt: now })
      .where(eq(inventoryReservations.id, res.id));
  }

  for (const variantId of [...mutatedVariants].sort()) {
    await incrementVariantRevisionAndEnqueueSyncInTx(tx, accountId, variantId);
  }

  return { releasedCount: activeReservations.length };
}

export async function fulfillOrderInventoryInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    orderId: string;
    actorId: string;
    actorType: string;
  },
): Promise<{ fulfilledCount: number }> {
  const { accountId, orderId, actorId, actorType } = params;

  const activeReservations = await tx
    .select()
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.accountId, accountId),
        eq(inventoryReservations.orderId, orderId),
        eq(inventoryReservations.status, "ACTIVE"),
      ),
    )
    .orderBy(asc(inventoryReservations.variantId))
    .for("update");

  if (activeReservations.length === 0) {
    return { fulfilledCount: 0 };
  }

  const variantIds = [
    ...new Set(activeReservations.map((r) => r.variantId)),
  ].sort();

  await tx
    .select()
    .from(variantInventoryRevisions)
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        inArray(variantInventoryRevisions.variantId, variantIds),
      ),
    )
    .orderBy(asc(variantInventoryRevisions.variantId))
    .for("update");

  const lockedLevels = await tx
    .select()
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        inArray(inventoryLevels.variantId, variantIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId))
    .for("update");

  const levelMap = new Map(lockedLevels.map((l) => [l.variantId, l]));

  // Aggregate required physical stock per variantId and reject if insufficient
  const requiredByVariant = new Map<string, number>();
  for (const res of activeReservations) {
    requiredByVariant.set(
      res.variantId,
      (requiredByVariant.get(res.variantId) ?? 0) + res.quantity,
    );
  }

  for (const [variantId, qty] of requiredByVariant.entries()) {
    const lvl = levelMap.get(variantId);
    if (!lvl || lvl.onHand < qty) {
      throw new InventoryDomainError(
        "INSUFFICIENT_PHYSICAL_STOCK",
        `Cannot dispatch order '${orderId}': onHand=${lvl?.onHand ?? 0}, required=${qty} for variant '${variantId}'.`,
      );
    }
  }

  const now = new Date();
  const mutatedVariants = new Set<string>();

  for (const res of activeReservations) {
    const lvl = levelMap.get(res.variantId);
    if (!lvl) continue;

    const newOnHand = lvl.onHand - res.quantity;
    const newReserved = Math.max(0, lvl.reserved - res.quantity);
    const newStockVersion = lvl.stockVersion + 1;

    const [updatedLvl] = await tx
      .update(inventoryLevels)
      .set({
        onHand: newOnHand,
        reserved: newReserved,
        stockVersion: newStockVersion,
        updatedAt: now,
      })
      .where(eq(inventoryLevels.id, lvl.id))
      .returning();

    if (updatedLvl) {
      levelMap.set(res.variantId, updatedLvl);
    }

    const [revRow] = await tx
      .select({ revision: variantInventoryRevisions.revision })
      .from(variantInventoryRevisions)
      .where(
        and(
          eq(variantInventoryRevisions.accountId, accountId),
          eq(variantInventoryRevisions.variantId, res.variantId),
        ),
      )
      .limit(1);

    await tx.insert(inventoryMovements).values({
      accountId,
      variantId: res.variantId,
      type: InventoryMovementType.DISPATCH,
      deltaOnHand: -res.quantity,
      deltaReserved: -res.quantity,
      resultingOnHand: newOnHand,
      resultingReserved: newReserved,
      resultingStockVersion: newStockVersion,
      resultingAggregateRevision: (revRow?.revision ?? 0) + 1,
      expiresAt: null,
      reason: `Order dispatched (${orderId})`,
      referenceType: InventoryReferenceType.ORDER,
      referenceId: orderId,
      actorId,
      actorType,
    });

    await deductInventoryLotsFefoInTx(tx, {
      accountId,
      variantId: res.variantId,
      quantity: res.quantity,
      now,
      includeExpired: false,
    });

    await tx
      .update(inventoryReservations)
      .set({ status: "FULFILLED", updatedAt: now })
      .where(eq(inventoryReservations.id, res.id));

    mutatedVariants.add(res.variantId);
  }

  for (const variantId of [...mutatedVariants].sort()) {
    await incrementVariantRevisionAndEnqueueSyncInTx(tx, accountId, variantId);
  }

  return { fulfilledCount: activeReservations.length };
}
