import {
  and,
  asc,
  auditLogs,
  deliveries,
  deliveryItems,
  eq,
  inArray,
  incrementVariantRevisionAndEnqueueSyncInTx,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  isNull,
  productVariants,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  DeliveryStatus,
  InventoryMovementType,
  InventoryReferenceType,
  toAuditActorType,
  type DeliveryDetail,
  type UpdateDeliveryRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import {
  formatPriceNumeric,
  normalizeCurrency,
  normalizeOptionalText,
  validateExpiresAt,
} from "./helpers";
import {
  ensureAndLockRevisionsAndLevelsInTx,
  hydrateDeliveryDetailInTx,
  lockAndValidateStandardVariantsInTx,
} from "./tx-helpers";

export async function updateDeliveryOperation(
  db: DbClient,
  auth: AuthContext,
  deliveryId: string,
  input: UpdateDeliveryRequest,
): Promise<DeliveryDetail> {
  const normalizedItems = input.items.map((item, idx) => ({
    id: item.id,
    variantId: item.variantId,
    quantity: item.quantity,
    expiresAt: validateExpiresAt(item.expiresAt),
    unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
    currency: item.currency ? normalizeCurrency(item.currency) : undefined,
    updateVariantPurchasePrice: item.updateVariantPurchasePrice,
    sortOrder: idx,
  }));

  return db.transaction(async (tx) => {
    const [existingDelivery] = await tx
      .select()
      .from(deliveries)
      .where(
        and(
          eq(deliveries.accountId, auth.accountId),
          eq(deliveries.id, deliveryId),
          isNull(deliveries.deletedAt),
        ),
      )
      .for("update");

    if (!existingDelivery) {
      throw new NotFoundError(`Delivery '${deliveryId}' not found.`);
    }

    if (existingDelivery.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new ConflictError(
        "This delivery was modified by someone else. Reload and try again.",
      );
    }

    if (existingDelivery.status === DeliveryStatus.DRAFT) {
      const nextPlannedAt = input.plannedAt
        ? new Date(input.plannedAt)
        : input.plannedAt === null
          ? null
          : existingDelivery.plannedAt;
      if (nextPlannedAt && Number.isNaN(nextPlannedAt.getTime())) {
        throw new UnprocessableEntityError("Invalid plannedAt timestamp.");
      }

      const now = new Date();
      const variantIds = normalizedItems.map((item) => item.variantId);
      const variantsMap = await lockAndValidateStandardVariantsInTx(
        tx,
        auth.accountId,
        variantIds,
      );

      await tx
        .delete(deliveryItems)
        .where(
          and(
            eq(deliveryItems.accountId, auth.accountId),
            eq(deliveryItems.deliveryId, existingDelivery.id),
          ),
        );

      for (const item of normalizedItems) {
        const variant = variantsMap.get(item.variantId);
        if (!variant) {
          throw new Error("Locked variant missing.");
        }
        await tx.insert(deliveryItems).values({
          accountId: auth.accountId,
          deliveryId: existingDelivery.id,
          variantId: item.variantId,
          lotId: null,
          quantity: item.quantity,
          expiresAt: item.expiresAt,
          unitPurchasePriceGross: item.unitPurchasePriceGross,
          currency: item.currency ?? variant.currency,
          sortOrder: item.sortOrder,
          createdAt: now,
          updatedAt: now,
        });
      }

      const [updatedDraft] = await tx
        .update(deliveries)
        .set({
          supplierName:
            input.supplierName !== undefined
              ? normalizeOptionalText(input.supplierName)
              : existingDelivery.supplierName,
          externalDocumentNumber:
            input.externalDocumentNumber !== undefined
              ? normalizeOptionalText(input.externalDocumentNumber)
              : existingDelivery.externalDocumentNumber,
          plannedAt: nextPlannedAt,
          notes:
            input.notes !== undefined
              ? normalizeOptionalText(input.notes)
              : existingDelivery.notes,
          updatedAt: now,
        })
        .where(eq(deliveries.id, existingDelivery.id))
        .returning();

      if (!updatedDraft) {
        throw new Error("Failed to update planned delivery.");
      }

      return hydrateDeliveryDetailInTx(tx, auth.accountId, updatedDraft);
    }

    const nextReceivedAt = input.receivedAt
      ? new Date(input.receivedAt)
      : (existingDelivery.receivedAt ?? existingDelivery.createdAt);
    if (Number.isNaN(nextReceivedAt.getTime())) {
      throw new UnprocessableEntityError("Invalid receivedAt timestamp.");
    }

    const existingItems = await tx
      .select()
      .from(deliveryItems)
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          eq(deliveryItems.deliveryId, deliveryId),
        ),
      )
      .orderBy(asc(deliveryItems.id));

    const existingById = new Map(existingItems.map((item) => [item.id, item]));

    const seenInputIds = new Set<string>();
    for (const item of normalizedItems) {
      if (!item.id) {
        continue;
      }
      if (seenInputIds.has(item.id)) {
        throw new UnprocessableEntityError(
          "Duplicate delivery item id in update payload.",
        );
      }
      seenInputIds.add(item.id);
      const match = existingById.get(item.id);
      if (!match) {
        throw new UnprocessableEntityError(
          `Delivery item '${item.id}' does not belong to this delivery.`,
        );
      }
      if (match.variantId !== item.variantId) {
        throw new UnprocessableEntityError(
          "Cannot change the product variant of an existing delivery line. Remove the line and add the new variant instead.",
        );
      }
    }

    const allVariantIds = [
      ...existingItems.map((item) => item.variantId),
      ...normalizedItems.map((item) => item.variantId),
    ];

    const now = new Date();
    const variantsMap = await lockAndValidateStandardVariantsInTx(
      tx,
      auth.accountId,
      allVariantIds,
    );

    const latestPriceByVariant = new Map<string, string>();
    for (const item of normalizedItems) {
      const shouldUpdateLinePrice =
        item.updateVariantPurchasePrice === true ||
        (input.updateVariantPurchasePrices === true &&
          item.updateVariantPurchasePrice !== false);
      if (!shouldUpdateLinePrice || item.unitPurchasePriceGross === null) {
        continue;
      }
      const variant = variantsMap.get(item.variantId);
      if (!variant) {
        continue;
      }
      const existing = item.id ? existingById.get(item.id) : undefined;
      const effectiveCurrency = (
        item.currency ??
        existing?.currency ??
        variant.currency
      ).toUpperCase();
      const variantCurrency = variant.currency.toUpperCase();
      if (effectiveCurrency !== variantCurrency) {
        throw new UnprocessableEntityError(
          `Cannot update purchase price for ${variant.productName} (${variant.sku}): line currency ${effectiveCurrency} does not match variant currency ${variantCurrency}. Uncheck "Update product purchase prices" to save a foreign-currency line.`,
        );
      }
      latestPriceByVariant.set(item.variantId, item.unitPurchasePriceGross);
    }

    const { revisionsMap, levelsMap } =
      await ensureAndLockRevisionsAndLevelsInTx(
        tx,
        auth.accountId,
        allVariantIds,
        now,
      );

    const lotIds = existingItems
      .map((item) => item.lotId)
      .filter((id): id is string => id !== null)
      .sort((a, b) => a.localeCompare(b));

    const lockedLots =
      lotIds.length > 0
        ? await tx
            .select()
            .from(inventoryLots)
            .where(
              and(
                eq(inventoryLots.accountId, auth.accountId),
                inArray(inventoryLots.id, lotIds),
              ),
            )
            .orderBy(asc(inventoryLots.id))
            .for("update")
        : [];

    const lotsById = new Map(lockedLots.map((lot) => [lot.id, lot]));

    const netDeltaByVariant = new Map<string, number>();
    const removedItems = existingItems.filter(
      (item) => !seenInputIds.has(item.id),
    );

    for (const removed of removedItems) {
      const lot = removed.lotId ? lotsById.get(removed.lotId) : undefined;
      const consumed = lot
        ? Math.max(0, lot.initialQuantity - lot.remainingQuantity)
        : 0;
      if (consumed > 0) {
        const v = variantsMap.get(removed.variantId);
        throw new UnprocessableEntityError(
          `Cannot remove ${v?.productName ?? "item"} (${v?.sku ?? removed.variantId}): ${consumed} pcs from this delivery line were already sold or used. Reduce quantity to ${consumed} instead.`,
        );
      }
      netDeltaByVariant.set(
        removed.variantId,
        (netDeltaByVariant.get(removed.variantId) ?? 0) - removed.quantity,
      );
    }

    for (const item of normalizedItems) {
      if (!item.id) {
        netDeltaByVariant.set(
          item.variantId,
          (netDeltaByVariant.get(item.variantId) ?? 0) + item.quantity,
        );
        continue;
      }
      const existing = existingById.get(item.id);
      if (!existing) {
        continue;
      }
      const delta = item.quantity - existing.quantity;
      if (delta < 0) {
        const lot = existing.lotId ? lotsById.get(existing.lotId) : undefined;
        const consumed = lot
          ? Math.max(0, lot.initialQuantity - lot.remainingQuantity)
          : 0;
        if (item.quantity < consumed) {
          const v = variantsMap.get(item.variantId);
          throw new UnprocessableEntityError(
            `Cannot reduce ${v?.productName ?? "item"} (${v?.sku ?? item.variantId}) below ${consumed} pcs: those units were already sold or used.`,
          );
        }
      }
      if (delta !== 0) {
        netDeltaByVariant.set(
          item.variantId,
          (netDeltaByVariant.get(item.variantId) ?? 0) + delta,
        );
      }
    }

    for (const [variantId, netDelta] of netDeltaByVariant.entries()) {
      if (netDelta >= 0) {
        continue;
      }
      const level = levelsMap.get(variantId);
      if (!level || level.onHand + netDelta < 0) {
        const v = variantsMap.get(variantId);
        throw new UnprocessableEntityError(
          `Insufficient on-hand stock for ${v?.productName ?? "item"} (${v?.sku ?? variantId}) to apply this delivery change.`,
        );
      }
    }

    const revisionByVariant = new Map<string, number>(revisionsMap);
    const changedVariantIds = Array.from(netDeltaByVariant.entries())
      .filter(([, delta]) => delta !== 0)
      .map(([variantId]) => variantId)
      .sort((a, b) => a.localeCompare(b));

    for (const variantId of changedVariantIds) {
      const rev = await incrementVariantRevisionAndEnqueueSyncInTx(
        tx,
        auth.accountId,
        variantId,
      );
      revisionByVariant.set(variantId, rev);
    }

    const receivedAtChanged =
      nextReceivedAt.getTime() !==
      (existingDelivery.receivedAt ?? existingDelivery.createdAt).getTime();

    const addedItems: typeof normalizedItems = [];
    const existingUpdates: Array<{
      item: (typeof normalizedItems)[number];
      existing: (typeof existingItems)[number];
      delta: number;
    }> = [];

    for (const item of normalizedItems) {
      if (!item.id) {
        addedItems.push(item);
        continue;
      }
      const existing = existingById.get(item.id);
      if (!existing) {
        continue;
      }
      existingUpdates.push({
        item,
        existing,
        delta: item.quantity - existing.quantity,
      });
    }
    existingUpdates.sort((a, b) => b.delta - a.delta);

    for (const item of addedItems) {
      const variant = variantsMap.get(item.variantId);
      const level = levelsMap.get(item.variantId);
      if (!variant || !level) {
        throw new Error("Locked variant or inventory level missing.");
      }

      const newOnHand = level.onHand + item.quantity;
      const newStockVersion = level.stockVersion + 1;
      const [updatedLevel] = await tx
        .update(inventoryLevels)
        .set({
          onHand: newOnHand,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, level.id))
        .returning();

      if (!updatedLevel) {
        throw new Error("Failed to update inventory level.");
      }
      levelsMap.set(item.variantId, updatedLevel);

      const [movement] = await tx
        .insert(inventoryMovements)
        .values({
          accountId: auth.accountId,
          variantId: item.variantId,
          type: InventoryMovementType.RECEIPT,
          deltaOnHand: item.quantity,
          deltaReserved: 0,
          resultingOnHand: newOnHand,
          resultingReserved: updatedLevel.reserved,
          resultingStockVersion: newStockVersion,
          resultingAggregateRevision:
            revisionByVariant.get(item.variantId) ?? 0,
          expiresAt: item.expiresAt,
          reason: `Delivery ${existingDelivery.number} edited (line added)`,
          referenceType: InventoryReferenceType.DELIVERY,
          referenceId: existingDelivery.id,
          actorId: auth.actorId,
          actorType: toAuditActorType(auth.actorType),
        })
        .returning();

      if (!movement) {
        throw new Error("Failed to persist delivery movement.");
      }

      const [lot] = await tx
        .insert(inventoryLots)
        .values({
          accountId: auth.accountId,
          variantId: item.variantId,
          sourceMovementId: movement.id,
          receivedAt: nextReceivedAt,
          expiresAt: item.expiresAt,
          initialQuantity: item.quantity,
          remainingQuantity: item.quantity,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!lot) {
        throw new Error("Failed to persist delivery lot.");
      }

      await tx.insert(deliveryItems).values({
        accountId: auth.accountId,
        deliveryId: existingDelivery.id,
        variantId: item.variantId,
        lotId: lot.id,
        quantity: item.quantity,
        expiresAt: item.expiresAt,
        unitPurchasePriceGross: item.unitPurchasePriceGross,
        currency: item.currency ?? variant.currency,
        sortOrder: item.sortOrder,
        createdAt: now,
        updatedAt: now,
      });
    }

    for (const { item, existing, delta } of existingUpdates) {
      const level = levelsMap.get(item.variantId);
      if (!level) {
        throw new Error("Locked inventory level missing.");
      }
      const lot = existing.lotId ? lotsById.get(existing.lotId) : undefined;

      if (lot) {
        const needsLotUpdate =
          delta !== 0 || lot.expiresAt !== item.expiresAt || receivedAtChanged;
        if (needsLotUpdate) {
          await tx
            .update(inventoryLots)
            .set({
              initialQuantity: item.quantity,
              remainingQuantity: lot.remainingQuantity + delta,
              expiresAt: item.expiresAt,
              receivedAt: nextReceivedAt,
              updatedAt: now,
            })
            .where(
              and(
                eq(inventoryLots.accountId, auth.accountId),
                eq(inventoryLots.id, lot.id),
              ),
            );
        }
      }

      await tx
        .update(deliveryItems)
        .set({
          quantity: item.quantity,
          expiresAt: item.expiresAt,
          unitPurchasePriceGross: item.unitPurchasePriceGross,
          currency: item.currency ?? existing.currency,
          sortOrder: item.sortOrder,
          updatedAt: now,
        })
        .where(
          and(
            eq(deliveryItems.accountId, auth.accountId),
            eq(deliveryItems.id, existing.id),
          ),
        );

      if (delta !== 0) {
        const newOnHand = level.onHand + delta;
        const newStockVersion = level.stockVersion + 1;
        const [updatedLevel] = await tx
          .update(inventoryLevels)
          .set({
            onHand: newOnHand,
            stockVersion: newStockVersion,
            updatedAt: now,
          })
          .where(eq(inventoryLevels.id, level.id))
          .returning();

        if (!updatedLevel) {
          throw new Error("Failed to update inventory level.");
        }
        levelsMap.set(item.variantId, updatedLevel);

        await tx.insert(inventoryMovements).values({
          accountId: auth.accountId,
          variantId: item.variantId,
          type: InventoryMovementType.ADJUSTMENT,
          deltaOnHand: delta,
          deltaReserved: 0,
          resultingOnHand: newOnHand,
          resultingReserved: updatedLevel.reserved,
          resultingStockVersion: newStockVersion,
          resultingAggregateRevision:
            revisionByVariant.get(item.variantId) ?? 0,
          expiresAt: delta > 0 ? item.expiresAt : null,
          reason: `Delivery ${existingDelivery.number} edited`,
          referenceType: InventoryReferenceType.DELIVERY,
          referenceId: existingDelivery.id,
          actorId: auth.actorId,
          actorType: toAuditActorType(auth.actorType),
        });
      }
    }

    for (const removed of removedItems) {
      const level = levelsMap.get(removed.variantId);
      if (!level) {
        throw new Error("Locked inventory level missing.");
      }

      await tx
        .delete(deliveryItems)
        .where(
          and(
            eq(deliveryItems.accountId, auth.accountId),
            eq(deliveryItems.id, removed.id),
          ),
        );

      if (removed.lotId) {
        await tx
          .delete(inventoryLots)
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              eq(inventoryLots.id, removed.lotId),
            ),
          );
      }

      const newOnHand = level.onHand - removed.quantity;
      const newStockVersion = level.stockVersion + 1;
      const [updatedLevel] = await tx
        .update(inventoryLevels)
        .set({
          onHand: newOnHand,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, level.id))
        .returning();

      if (!updatedLevel) {
        throw new Error("Failed to update inventory level.");
      }
      levelsMap.set(removed.variantId, updatedLevel);

      await tx.insert(inventoryMovements).values({
        accountId: auth.accountId,
        variantId: removed.variantId,
        type: InventoryMovementType.ADJUSTMENT,
        deltaOnHand: -removed.quantity,
        deltaReserved: 0,
        resultingOnHand: newOnHand,
        resultingReserved: updatedLevel.reserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision:
          revisionByVariant.get(removed.variantId) ?? 0,
        expiresAt: null,
        reason: `Delivery ${existingDelivery.number} edited (line removed)`,
        referenceType: InventoryReferenceType.DELIVERY,
        referenceId: existingDelivery.id,
        actorId: auth.actorId,
        actorType: toAuditActorType(auth.actorType),
      });
    }

    for (const [variantId, price] of latestPriceByVariant.entries()) {
      await tx
        .update(productVariants)
        .set({
          purchasePriceGross: price,
          updatedAt: now,
        })
        .where(
          and(
            eq(productVariants.accountId, auth.accountId),
            eq(productVariants.id, variantId),
          ),
        );
    }

    const [updatedDelivery] = await tx
      .update(deliveries)
      .set({
        supplierName:
          input.supplierName !== undefined
            ? normalizeOptionalText(input.supplierName)
            : existingDelivery.supplierName,
        externalDocumentNumber:
          input.externalDocumentNumber !== undefined
            ? normalizeOptionalText(input.externalDocumentNumber)
            : existingDelivery.externalDocumentNumber,
        receivedAt: nextReceivedAt,
        notes:
          input.notes !== undefined
            ? normalizeOptionalText(input.notes)
            : existingDelivery.notes,
        updatedAt: now,
      })
      .where(
        and(
          eq(deliveries.accountId, auth.accountId),
          eq(deliveries.id, deliveryId),
        ),
      )
      .returning();

    if (!updatedDelivery) {
      throw new Error("Failed to update delivery.");
    }

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "delivery.updated",
      resource: "delivery",
      resourceId: updatedDelivery.id,
      changes: {
        number: updatedDelivery.number,
        changedVariants: changedVariantIds.length,
        removedLines: removedItems.length,
      },
    });

    return hydrateDeliveryDetailInTx(tx, auth.accountId, updatedDelivery);
  });
}

export async function deleteDeliveryOperation(
  db: DbClient,
  auth: AuthContext,
  deliveryId: string,
): Promise<void> {
  return db.transaction(async (tx) => {
    const [existingDelivery] = await tx
      .select()
      .from(deliveries)
      .where(
        and(
          eq(deliveries.accountId, auth.accountId),
          eq(deliveries.id, deliveryId),
          isNull(deliveries.deletedAt),
        ),
      )
      .for("update");

    if (!existingDelivery) {
      throw new NotFoundError(`Delivery '${deliveryId}' not found.`);
    }

    if (existingDelivery.status === DeliveryStatus.DRAFT) {
      const now = new Date();
      await tx
        .update(deliveries)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(deliveries.accountId, auth.accountId),
            eq(deliveries.id, deliveryId),
          ),
        );
      await tx.insert(auditLogs).values({
        accountId: auth.accountId,
        actorId: auth.actorId,
        actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        action: "delivery.draft_deleted",
        resource: "delivery",
        resourceId: existingDelivery.id,
        changes: {
          number: existingDelivery.number,
          status: DeliveryStatus.DRAFT,
        },
      });
      return;
    }

    const existingItems = await tx
      .select()
      .from(deliveryItems)
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          eq(deliveryItems.deliveryId, deliveryId),
        ),
      )
      .orderBy(asc(deliveryItems.id));

    const totalByVariant = new Map<string, number>();
    for (const item of existingItems) {
      totalByVariant.set(
        item.variantId,
        (totalByVariant.get(item.variantId) ?? 0) + item.quantity,
      );
    }

    const now = new Date();
    const variantIds = Array.from(totalByVariant.keys()).sort((a, b) =>
      a.localeCompare(b),
    );

    if (variantIds.length > 0) {
      await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.accountId, auth.accountId),
            inArray(productVariants.id, variantIds),
          ),
        )
        .orderBy(asc(productVariants.id))
        .for("update");
    }

    const { levelsMap } = await ensureAndLockRevisionsAndLevelsInTx(
      tx,
      auth.accountId,
      variantIds,
      now,
    );

    const lotIds = existingItems
      .map((item) => item.lotId)
      .filter((id): id is string => id !== null)
      .sort((a, b) => a.localeCompare(b));

    const lockedLots =
      lotIds.length > 0
        ? await tx
            .select()
            .from(inventoryLots)
            .where(
              and(
                eq(inventoryLots.accountId, auth.accountId),
                inArray(inventoryLots.id, lotIds),
              ),
            )
            .orderBy(asc(inventoryLots.id))
            .for("update")
        : [];

    const lotsById = new Map(lockedLots.map((lot) => [lot.id, lot]));

    for (const item of existingItems) {
      const lot = item.lotId ? lotsById.get(item.lotId) : undefined;
      const consumed = lot
        ? Math.max(0, lot.initialQuantity - lot.remainingQuantity)
        : 0;
      if (consumed > 0) {
        throw new UnprocessableEntityError(
          `Cannot delete delivery ${existingDelivery.number}: some units from this delivery were already sold or used.`,
        );
      }
    }

    for (const [variantId, qty] of totalByVariant.entries()) {
      const level = levelsMap.get(variantId);
      if (!level || level.onHand < qty) {
        throw new UnprocessableEntityError(
          `Cannot delete delivery ${existingDelivery.number}: insufficient on-hand stock to reverse received units.`,
        );
      }
    }

    const revisionByVariant = new Map<string, number>();
    for (const variantId of variantIds) {
      const rev = await incrementVariantRevisionAndEnqueueSyncInTx(
        tx,
        auth.accountId,
        variantId,
      );
      revisionByVariant.set(variantId, rev);
    }

    for (const item of existingItems) {
      const level = levelsMap.get(item.variantId);
      if (!level) {
        throw new Error("Locked inventory level missing.");
      }

      if (item.lotId) {
        await tx
          .delete(inventoryLots)
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              eq(inventoryLots.id, item.lotId),
            ),
          );
      }

      const newOnHand = level.onHand - item.quantity;
      const newStockVersion = level.stockVersion + 1;
      const [updatedLevel] = await tx
        .update(inventoryLevels)
        .set({
          onHand: newOnHand,
          stockVersion: newStockVersion,
          updatedAt: now,
        })
        .where(eq(inventoryLevels.id, level.id))
        .returning();

      if (!updatedLevel) {
        throw new Error("Failed to update inventory level.");
      }
      levelsMap.set(item.variantId, updatedLevel);

      await tx.insert(inventoryMovements).values({
        accountId: auth.accountId,
        variantId: item.variantId,
        type: InventoryMovementType.ADJUSTMENT,
        deltaOnHand: -item.quantity,
        deltaReserved: 0,
        resultingOnHand: newOnHand,
        resultingReserved: updatedLevel.reserved,
        resultingStockVersion: newStockVersion,
        resultingAggregateRevision: revisionByVariant.get(item.variantId) ?? 0,
        expiresAt: null,
        reason: `Delivery ${existingDelivery.number} deleted`,
        referenceType: InventoryReferenceType.DELIVERY,
        referenceId: existingDelivery.id,
        actorId: auth.actorId,
        actorType: toAuditActorType(auth.actorType),
      });
    }

    await tx
      .update(deliveries)
      .set({
        deletedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(deliveries.accountId, auth.accountId),
          eq(deliveries.id, deliveryId),
        ),
      );

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "delivery.deleted",
      resource: "delivery",
      resourceId: existingDelivery.id,
      changes: {
        number: existingDelivery.number,
        reversedItems: existingItems.length,
      },
    });
  });
}
