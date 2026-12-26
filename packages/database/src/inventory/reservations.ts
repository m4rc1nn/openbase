import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  computeSellableStock,
  InventoryMovementType,
  InventoryReferenceType,
  type AuditActorType,
} from "@openbase/contracts";
import {
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  variantInventoryRevisions,
} from "../schema/inventory";
import { productListings } from "../schema/product-listings";
import { productVariants } from "../schema/products";
import { deductInventoryLotsFefoInTx } from "./mappers-and-lots";
import { incrementVariantRevisionAndEnqueueSyncInTx } from "./revisions";
import {
  InventoryDomainError,
  type DbExecutor,
  type InventoryOrderLineInput,
  type OrderInventoryWarning,
} from "./types";

async function matchOrderItemsToVariantsInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    integrationId?: string;
    items: readonly InventoryOrderLineInput[];
  },
): Promise<{
  matchedItems: Array<{ item: InventoryOrderLineInput; variantId: string }>;
  warnings: OrderInventoryWarning[];
}> {
  const { accountId, integrationId, items } = params;
  const matchedItems: Array<{
    item: InventoryOrderLineInput;
    variantId: string;
  }> = [];
  const warnings: OrderInventoryWarning[] = [];

  for (const item of items) {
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

  return { matchedItems, warnings };
}

export async function reserveOrderInventoryInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    integrationId?: string;
    orderId: string;
    items: readonly InventoryOrderLineInput[];
    actorId: string;
    actorType: AuditActorType;
  },
): Promise<{ warnings: OrderInventoryWarning[] }> {
  const { accountId, integrationId, orderId, items, actorId, actorType } =
    params;

  if (items.length === 0) {
    return { warnings: [] };
  }

  const { matchedItems, warnings } = await matchOrderItemsToVariantsInTx(tx, {
    accountId,
    integrationId,
    items,
  });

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
    actorType: AuditActorType;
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
    actorType: AuditActorType;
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
