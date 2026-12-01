import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  computeSellableStock,
  computeUnreservedStock,
  InventoryMovementType,
  InventoryReferenceType,
  OUTBOX_WORKFLOW_MAP,
  type InventoryLevel,
  type InventoryMovement,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
import type { DbClient } from "../client";
import { integrations } from "../schema/integrations";
import {
  inventoryLevels,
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
  | "IDEMPOTENCY_KEY_REUSED";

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
          reason: input.reason,
        }
      : {
          mode: input.mode,
          variantId: input.variantId,
          movementType: input.movementType,
          delta: input.delta,
          reason: input.reason,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export async function incrementVariantRevisionAndEnqueueSyncInTx(
  tx: DbExecutor,
  accountId: string,
  variantId: string,
  options: { skipOutboxSync?: boolean } = {},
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

  const now = new Date();

  for (const listing of activeListings) {
    await tx
      .update(productListings)
      .set({
        requestedVersion: sql`GREATEST(${productListings.requestedVersion}, ${revision})`,
        updatedAt: now,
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
    reason: row.reason,
    referenceType: toReferenceType(row.referenceType),
    referenceId: row.referenceId,
    actorId: row.actorId,
    actorType: row.actorType,
    createdAt: row.createdAt.toISOString(),
  };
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

  const newOnHand = level.onHand + deltaOnHand;
  if (newOnHand < 0) {
    throw new InventoryDomainError(
      "NEGATIVE_ON_HAND",
      `Adjustment would result in negative physical stock (${newOnHand}).`,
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

  const uniqueVariantIds = [
    ...new Set(matchedItems.map((m) => m.variantId)),
  ].sort();

  // Ensure level & revision exist for every matched variant
  for (const variantId of uniqueVariantIds) {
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

  for (const { item, variantId } of matchedItems) {
    const existingRes = await tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.accountId, accountId),
          eq(inventoryReservations.orderItemId, item.orderItemId),
          eq(inventoryReservations.status, "ACTIVE"),
        ),
      )
      .for("update");

    const currentReservedQty = existingRes.reduce(
      (sum, row) => sum + row.quantity,
      0,
    );

    if (currentReservedQty === item.quantity) {
      continue;
    }

    const lvl = levelMap.get(variantId);
    if (!lvl) {
      continue;
    }

    if (currentReservedQty < item.quantity) {
      const needed = item.quantity - currentReservedQty;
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
          requestedQuantity: item.quantity,
          shortageQuantity: shortage,
          message: `Insufficient sellable stock for SKU '${item.sku}' (shortage: ${shortage}).`,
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
        reason: `Order reservation (${orderId})`,
        referenceType: InventoryReferenceType.ORDER,
        referenceId: orderId,
        actorId,
        actorType,
      });
    } else {
      const toRelease = currentReservedQty - item.quantity;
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
        if (item.quantity <= 0) {
          await tx
            .update(inventoryReservations)
            .set({ status: "RELEASED", updatedAt: now })
            .where(eq(inventoryReservations.id, activeRow.id));
        } else {
          await tx
            .update(inventoryReservations)
            .set({ quantity: item.quantity, updatedAt: now })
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
      reason: `Order dispatched (${orderId})`,
      referenceType: InventoryReferenceType.ORDER,
      referenceId: orderId,
      actorId,
      actorType,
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
