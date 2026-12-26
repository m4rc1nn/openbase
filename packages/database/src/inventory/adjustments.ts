import { and, eq, isNull, sql } from "drizzle-orm";
import {
  InventoryMovementType,
  InventoryReferenceType,
  isValidIsoCalendarDate,
  type AuditActorType,
  type InventoryLevel,
  type InventoryMovement,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
import {
  inventoryLevels,
  inventoryMovements,
  variantInventoryRevisions,
} from "../schema/inventory";
import { productVariants } from "../schema/products";
import {
  createInventoryLotInTx,
  deductInventoryLotsFefoInTx,
  toInventoryLevelDto,
  toInventoryMovementDto,
} from "./mappers-and-lots";
import { incrementVariantRevisionAndEnqueueSyncInTx } from "./revisions";
import {
  hashStockAdjustmentRequest,
  InventoryDomainError,
  type DbExecutor,
} from "./types";

export async function applyStockAdjustmentInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    actorId: string;
    actorType: AuditActorType;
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
  let newMinStockAlert = level.minStockAlert;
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
    if (input.minStockAlert !== undefined) {
      newMinStockAlert = input.minStockAlert;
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
      minStockAlert: newMinStockAlert,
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
