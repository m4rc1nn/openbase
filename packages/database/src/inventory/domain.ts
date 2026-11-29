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
import { warehouses } from "../schema/warehouses";

export type DbExecutor = Pick<
  DbClient,
  "select" | "insert" | "update" | "delete" | "execute"
>;

export type InventoryDomainErrorCode =
  | "WAREHOUSE_NOT_FOUND"
  | "VARIANT_NOT_FOUND"
  | "STOCK_VERSION_CONFLICT"
  | "INSUFFICIENT_PHYSICAL_STOCK"
  | "NEGATIVE_ON_HAND"
  | "INVALID_ADJUSTMENT_DELTA"
  | "IDEMPOTENCY_KEY_REUSED"
  | "DEFAULT_WAREHOUSE_PROTECTED"
  | "WAREHOUSE_HAS_ACTIVE_RESERVATIONS";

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

export interface WarehouseAllocationCandidate {
  warehouseId: string;
  code: string;
  isDefault: boolean;
  onHand: number;
  reserved: number;
  safetyStock: number;
}

export interface WarehouseAllocationSplit {
  warehouseId: string;
  quantity: number;
  shortageQuantity: number;
}

/**
 * Pure deterministic multi-warehouse allocation algorithm:
 * 1. Allocates up to `sellable` from each active warehouse in order (default first).
 * 2. Any remaining unallocated quantity falls back onto the default warehouse as an explicit shortage.
 */
export function allocateQuantityAcrossWarehouses(
  candidates: readonly WarehouseAllocationCandidate[],
  quantityNeeded: number,
): { splits: WarehouseAllocationSplit[]; totalShortage: number } {
  if (quantityNeeded <= 0 || candidates.length === 0) {
    return { splits: [], totalShortage: 0 };
  }

  const ordered = [...candidates].sort((a, b) => {
    if (a.isDefault !== b.isDefault) {
      return a.isDefault ? -1 : 1;
    }
    const codeCompare = a.code.localeCompare(b.code);
    if (codeCompare !== 0) {
      return codeCompare;
    }
    return a.warehouseId.localeCompare(b.warehouseId);
  });

  const allocations = new Map<
    string,
    { quantity: number; shortageQuantity: number }
  >();
  let remaining = quantityNeeded;

  for (const wh of ordered) {
    if (remaining <= 0) {
      break;
    }
    const sellable = computeSellableStock(
      wh.onHand,
      wh.reserved,
      wh.safetyStock,
    );
    if (sellable <= 0) {
      continue;
    }
    const take = Math.min(sellable, remaining);
    allocations.set(wh.warehouseId, { quantity: take, shortageQuantity: 0 });
    remaining -= take;
  }

  let totalShortage = 0;
  if (remaining > 0) {
    const defaultWh = ordered[0];
    if (defaultWh) {
      const existing = allocations.get(defaultWh.warehouseId) ?? {
        quantity: 0,
        shortageQuantity: 0,
      };
      allocations.set(defaultWh.warehouseId, {
        quantity: existing.quantity + remaining,
        shortageQuantity: existing.shortageQuantity + remaining,
      });
      totalShortage = remaining;
    }
  }

  const splits: WarehouseAllocationSplit[] = [];
  for (const wh of ordered) {
    const entry = allocations.get(wh.warehouseId);
    if (entry && entry.quantity > 0) {
      splits.push({
        warehouseId: wh.warehouseId,
        quantity: entry.quantity,
        shortageQuantity: entry.shortageQuantity,
      });
    }
  }

  return { splits, totalShortage };
}

export function hashStockAdjustmentRequest(
  input: StockAdjustmentRequest,
): string {
  const canonical =
    input.mode === "SET"
      ? {
          mode: input.mode,
          warehouseId: input.warehouseId,
          variantId: input.variantId,
          quantity: input.quantity,
          expectedStockVersion: input.expectedStockVersion,
          safetyStock: input.safetyStock ?? null,
          reason: input.reason,
        }
      : {
          mode: input.mode,
          warehouseId: input.warehouseId,
          variantId: input.variantId,
          movementType: input.movementType,
          delta: input.delta,
          reason: input.reason,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export async function ensureDefaultWarehouseInTx(
  tx: DbExecutor,
  accountId: string,
): Promise<typeof warehouses.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(warehouses)
    .where(
      and(
        eq(warehouses.accountId, accountId),
        eq(warehouses.isDefault, true),
        isNull(warehouses.deletedAt),
      ),
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  await tx
    .insert(warehouses)
    .values({
      accountId,
      code: "MAIN",
      name: "Main Warehouse",
      isDefault: true,
      isActive: true,
    })
    .onConflictDoNothing();

  const [created] = await tx
    .select()
    .from(warehouses)
    .where(
      and(
        eq(warehouses.accountId, accountId),
        eq(warehouses.isDefault, true),
        isNull(warehouses.deletedAt),
      ),
    )
    .limit(1);

  if (!created) {
    throw new Error(`Failed to provision default warehouse for ${accountId}.`);
  }

  return created;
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
  warehouse: typeof warehouses.$inferSelect;
  variant: typeof productVariants.$inferSelect;
  productName: string;
  aggregateRevision: number;
}): InventoryLevel {
  const { level, warehouse, variant, productName, aggregateRevision } = params;
  return {
    id: level.id,
    accountId: level.accountId,
    warehouseId: level.warehouseId,
    warehouseCode: warehouse.code,
    warehouseName: warehouse.name,
    warehouseIsDefault: warehouse.isDefault,
    warehouseIsActive: warehouse.isActive,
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
  warehouseCode?: string,
  sku?: string,
): InventoryMovement {
  return {
    id: row.id,
    accountId: row.accountId,
    warehouseId: row.warehouseId,
    warehouseCode,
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

  const [warehouse] = await tx
    .select()
    .from(warehouses)
    .where(
      and(
        eq(warehouses.accountId, accountId),
        eq(warehouses.id, input.warehouseId),
        isNull(warehouses.deletedAt),
      ),
    )
    .limit(1);

  if (!warehouse) {
    throw new InventoryDomainError(
      "WAREHOUSE_NOT_FOUND",
      `Warehouse '${input.warehouseId}' not found.`,
    );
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
      warehouseId: input.warehouseId,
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
        eq(inventoryLevels.warehouseId, input.warehouseId),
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
          warehouse,
          variant: variantRow.variant,
          productName: variantRow.productName,
          aggregateRevision: revRow?.revision ?? 0,
        }),
        movement: toInventoryMovementDto(
          existingMovement,
          warehouse.code,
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
  } else {
    deltaOnHand = input.delta;
    movementType = input.movementType;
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

  const newRevision = warehouse.isActive
    ? await incrementVariantRevisionAndEnqueueSyncInTx(
        tx,
        accountId,
        input.variantId,
        { skipOutboxSync: params.skipOutboxSync },
      )
    : await (async () => {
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
        return revRow?.revision ?? 0;
      })();

  const [movement] = await tx
    .insert(inventoryMovements)
    .values({
      accountId,
      warehouseId: input.warehouseId,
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
      warehouse,
      variant: variantRow.variant,
      productName: variantRow.productName,
      aggregateRevision: newRevision,
    }),
    movement: toInventoryMovementDto(
      movement,
      warehouse.code,
      variantRow.variant.sku,
    ),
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

  const defaultWh = await ensureDefaultWarehouseInTx(tx, accountId);
  const uniqueVariantIds = [
    ...new Set(matchedItems.map((m) => m.variantId)),
  ].sort();

  // Lock active warehouses in deterministic order
  const activeWarehouses = await tx
    .select()
    .from(warehouses)
    .where(
      and(
        eq(warehouses.accountId, accountId),
        eq(warehouses.isActive, true),
        isNull(warehouses.deletedAt),
      ),
    )
    .orderBy(asc(warehouses.code), asc(warehouses.id));

  // Ensure default warehouse level & revision exist for every matched variant
  for (const variantId of uniqueVariantIds) {
    await tx
      .insert(variantInventoryRevisions)
      .values({ accountId, variantId, revision: 0 })
      .onConflictDoNothing();

    await tx
      .insert(inventoryLevels)
      .values({
        accountId,
        warehouseId: defaultWh.id,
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

  // Lock levels in deterministic (variantId, warehouseId) order
  const activeWarehouseIds = activeWarehouses.map((w) => w.id);
  const lockedLevels =
    activeWarehouseIds.length > 0
      ? await tx
          .select()
          .from(inventoryLevels)
          .where(
            and(
              eq(inventoryLevels.accountId, accountId),
              inArray(inventoryLevels.variantId, uniqueVariantIds),
              inArray(inventoryLevels.warehouseId, activeWarehouseIds),
            ),
          )
          .orderBy(
            asc(inventoryLevels.variantId),
            asc(inventoryLevels.warehouseId),
          )
          .for("update")
      : [];

  const levelMap = new Map<string, typeof inventoryLevels.$inferSelect>();
  for (const lvl of lockedLevels) {
    levelMap.set(`${lvl.variantId}:${lvl.warehouseId}`, lvl);
  }

  const warehouseById = new Map(activeWarehouses.map((w) => [w.id, w]));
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

    if (currentReservedQty < item.quantity) {
      const needed = item.quantity - currentReservedQty;
      const candidates: WarehouseAllocationCandidate[] = activeWarehouses.map(
        (wh) => {
          const lvl = levelMap.get(`${variantId}:${wh.id}`);
          return {
            warehouseId: wh.id,
            code: wh.code,
            isDefault: wh.isDefault,
            onHand: lvl?.onHand ?? 0,
            reserved: lvl?.reserved ?? 0,
            safetyStock: lvl?.safetyStock ?? 0,
          };
        },
      );

      const { splits, totalShortage } = allocateQuantityAcrossWarehouses(
        candidates,
        needed,
      );

      if (totalShortage > 0) {
        warnings.push({
          type: "INSUFFICIENT_STOCK",
          orderItemId: item.orderItemId,
          sku: item.sku,
          variantId,
          requestedQuantity: item.quantity,
          shortageQuantity: totalShortage,
          message: `Insufficient sellable stock for SKU '${item.sku}' (shortage: ${totalShortage}).`,
        });
      }

      for (const split of splits) {
        let lvl = levelMap.get(`${variantId}:${split.warehouseId}`);
        if (!lvl) {
          await tx
            .insert(inventoryLevels)
            .values({
              accountId,
              warehouseId: split.warehouseId,
              variantId,
              onHand: 0,
              reserved: 0,
              safetyStock: 0,
              stockVersion: 0,
            })
            .onConflictDoNothing();
          const [createdLvl] = await tx
            .select()
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.warehouseId, split.warehouseId),
                eq(inventoryLevels.variantId, variantId),
              ),
            )
            .for("update");
          if (!createdLvl) continue;
          lvl = createdLvl;
          levelMap.set(`${variantId}:${split.warehouseId}`, lvl);
        }

        const newReserved = lvl.reserved + split.quantity;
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
          levelMap.set(`${variantId}:${split.warehouseId}`, updatedLvl);
        }

        const activeForWh = existingRes.find(
          (r) => r.warehouseId === split.warehouseId,
        );
        if (activeForWh) {
          await tx
            .update(inventoryReservations)
            .set({
              quantity: activeForWh.quantity + split.quantity,
              updatedAt: now,
            })
            .where(eq(inventoryReservations.id, activeForWh.id));
        } else {
          await tx.insert(inventoryReservations).values({
            accountId,
            orderId,
            orderItemId: item.orderItemId,
            warehouseId: split.warehouseId,
            variantId,
            quantity: split.quantity,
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
          warehouseId: split.warehouseId,
          variantId,
          type: InventoryMovementType.RESERVATION,
          deltaOnHand: 0,
          deltaReserved: split.quantity,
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
      }
    } else {
      // Quantity decreased: release excess starting from non-default warehouses
      let toRelease = currentReservedQty - item.quantity;
      const sortedRes = [...existingRes].sort((a, b) => {
        const aDef = warehouseById.get(a.warehouseId)?.isDefault ?? false;
        const bDef = warehouseById.get(b.warehouseId)?.isDefault ?? false;
        if (aDef !== bDef) return aDef ? 1 : -1;
        return a.warehouseId.localeCompare(b.warehouseId);
      });

      for (const res of sortedRes) {
        if (toRelease <= 0) break;
        const releaseQty = Math.min(res.quantity, toRelease);
        const lvl = levelMap.get(`${variantId}:${res.warehouseId}`);
        if (lvl) {
          const newReserved = Math.max(0, lvl.reserved - releaseQty);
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
            levelMap.set(`${variantId}:${res.warehouseId}`, updatedLvl);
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
            warehouseId: res.warehouseId,
            variantId,
            type: InventoryMovementType.RELEASE,
            deltaOnHand: 0,
            deltaReserved: -releaseQty,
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
        }

        if (releaseQty === res.quantity) {
          await tx
            .update(inventoryReservations)
            .set({ status: "RELEASED", updatedAt: now })
            .where(eq(inventoryReservations.id, res.id));
        } else {
          await tx
            .update(inventoryReservations)
            .set({ quantity: res.quantity - releaseQty, updatedAt: now })
            .where(eq(inventoryReservations.id, res.id));
        }
        mutatedVariants.add(variantId);
        toRelease -= releaseQty;
      }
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
    .orderBy(
      asc(inventoryReservations.variantId),
      asc(inventoryReservations.warehouseId),
    )
    .for("update");

  if (activeReservations.length === 0) {
    return { releasedCount: 0 };
  }

  const variantIds = [
    ...new Set(activeReservations.map((r) => r.variantId)),
  ].sort();
  const warehouseIds = [
    ...new Set(activeReservations.map((r) => r.warehouseId)),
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
        inArray(inventoryLevels.warehouseId, warehouseIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId), asc(inventoryLevels.warehouseId))
    .for("update");

  const levelMap = new Map(
    lockedLevels.map((l) => [`${l.variantId}:${l.warehouseId}`, l]),
  );
  const now = new Date();
  const activeWarehouseRows = await tx
    .select({ id: warehouses.id, isActive: warehouses.isActive })
    .from(warehouses)
    .where(inArray(warehouses.id, warehouseIds));
  const activeWhSet = new Set(
    activeWarehouseRows.filter((w) => w.isActive).map((w) => w.id),
  );

  const mutatedActiveVariants = new Set<string>();

  for (const res of activeReservations) {
    const lvl = levelMap.get(`${res.variantId}:${res.warehouseId}`);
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
        levelMap.set(`${res.variantId}:${res.warehouseId}`, updatedLvl);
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
        warehouseId: res.warehouseId,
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

      if (activeWhSet.has(res.warehouseId)) {
        mutatedActiveVariants.add(res.variantId);
      }
    }

    await tx
      .update(inventoryReservations)
      .set({ status: "RELEASED", updatedAt: now })
      .where(eq(inventoryReservations.id, res.id));
  }

  for (const variantId of [...mutatedActiveVariants].sort()) {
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
    .orderBy(
      asc(inventoryReservations.variantId),
      asc(inventoryReservations.warehouseId),
    )
    .for("update");

  if (activeReservations.length === 0) {
    return { fulfilledCount: 0 };
  }

  const variantIds = [
    ...new Set(activeReservations.map((r) => r.variantId)),
  ].sort();
  const warehouseIds = [
    ...new Set(activeReservations.map((r) => r.warehouseId)),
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
        inArray(inventoryLevels.warehouseId, warehouseIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId), asc(inventoryLevels.warehouseId))
    .for("update");

  const levelMap = new Map(
    lockedLevels.map((l) => [`${l.variantId}:${l.warehouseId}`, l]),
  );

  // Aggregate required physical stock per (variantId, warehouseId) and reject if insufficient
  const requiredByPair = new Map<
    string,
    { variantId: string; warehouseId: string; qty: number }
  >();
  for (const res of activeReservations) {
    const key = `${res.variantId}:${res.warehouseId}`;
    const existing = requiredByPair.get(key);
    if (existing) {
      existing.qty += res.quantity;
    } else {
      requiredByPair.set(key, {
        variantId: res.variantId,
        warehouseId: res.warehouseId,
        qty: res.quantity,
      });
    }
  }

  for (const [key, req] of requiredByPair.entries()) {
    const lvl = levelMap.get(key);
    if (!lvl || lvl.onHand < req.qty) {
      throw new InventoryDomainError(
        "INSUFFICIENT_PHYSICAL_STOCK",
        `Cannot dispatch order '${orderId}': warehouse '${req.warehouseId}' has onHand=${lvl?.onHand ?? 0}, required=${req.qty} for variant '${req.variantId}'.`,
      );
    }
  }

  const now = new Date();
  const mutatedVariants = new Set<string>();

  for (const res of activeReservations) {
    const lvl = levelMap.get(`${res.variantId}:${res.warehouseId}`);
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
      levelMap.set(`${res.variantId}:${res.warehouseId}`, updatedLvl);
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
      warehouseId: res.warehouseId,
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
