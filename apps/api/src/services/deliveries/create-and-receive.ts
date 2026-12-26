import {
  and,
  auditLogs,
  deliveries,
  deliveryItems,
  eq,
  incrementVariantRevisionAndEnqueueSyncInTx,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  isNull,
  productVariants,
  sql,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  DeliveryStatus,
  InventoryMovementType,
  InventoryReferenceType,
  toAuditActorType,
  type CreateDeliveryRequest,
  type DeliveryDetail,
  type ReceiveDeliveryRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import {
  computeCreateRequestHash,
  computeLegacyCreateRequestHash,
  computeReceiveRequestHash,
  formatPriceNumeric,
  normalizeCurrency,
  normalizeOptionalText,
  validateExpiresAt,
} from "./helpers";
import {
  ensureAndLockRevisionsAndLevelsInTx,
  generateNextDeliveryNumberInTx,
  generateNextDraftDeliveryNumberInTx,
  hydrateDeliveryDetailInTx,
  lockAndValidateStandardVariantsInTx,
  type LockedStandardVariant,
} from "./tx-helpers";

interface NormalizedReceiptLine {
  readonly id?: string;
  readonly variantId: string;
  readonly quantity: number;
  readonly expiresAt: string | null;
  readonly unitPurchasePriceGross: string | null;
  readonly currency: string | undefined;
  readonly sortOrder: number;
}

async function applyReceivedItemsInTx(
  tx: DbExecutor,
  params: {
    auth: AuthContext;
    deliveryId: string;
    number: string;
    movementReason: string;
    receivedAt: Date;
    now: Date;
    shouldUpdatePrices: boolean;
    normalizedItems: readonly NormalizedReceiptLine[];
    variantsMap: Map<string, LockedStandardVariant>;
    levelsMap: Map<string, typeof inventoryLevels.$inferSelect>;
  },
): Promise<void> {
  const {
    auth,
    deliveryId,
    movementReason,
    receivedAt,
    now,
    shouldUpdatePrices,
    normalizedItems,
    variantsMap,
    levelsMap,
  } = params;

  const affectedVariantIds = Array.from(
    new Set(normalizedItems.map((item) => item.variantId)),
  ).sort((a, b) => a.localeCompare(b));
  const latestRevisionByVariant = new Map<string, number>();
  for (const variantId of affectedVariantIds) {
    const newRev = await incrementVariantRevisionAndEnqueueSyncInTx(
      tx,
      auth.accountId,
      variantId,
    );
    latestRevisionByVariant.set(variantId, newRev);
  }

  const latestPriceByVariant = new Map<string, string>();
  for (const item of normalizedItems) {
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
          latestRevisionByVariant.get(item.variantId) ?? 0,
        expiresAt: item.expiresAt,
        reason: movementReason,
        referenceType: InventoryReferenceType.DELIVERY,
        referenceId: deliveryId,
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
        receivedAt,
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
      deliveryId,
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

    if (shouldUpdatePrices && item.unitPurchasePriceGross !== null) {
      latestPriceByVariant.set(item.variantId, item.unitPurchasePriceGross);
    }
  }

  if (shouldUpdatePrices) {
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
  }
}

export async function createDeliveryOperation(
  db: DbClient,
  auth: AuthContext,
  input: CreateDeliveryRequest,
  idempotencyKey?: string,
): Promise<DeliveryDetail> {
  const targetStatus = input.status ?? DeliveryStatus.RECEIVED;
  const isDraft = targetStatus === DeliveryStatus.DRAFT;
  const explicitPlannedAt = input.plannedAt ? new Date(input.plannedAt) : null;
  if (explicitPlannedAt && Number.isNaN(explicitPlannedAt.getTime())) {
    throw new UnprocessableEntityError("Invalid plannedAt timestamp.");
  }

  const trimmedKey = idempotencyKey?.trim() || null;
  const explicitReceivedAt = input.receivedAt
    ? new Date(input.receivedAt)
    : null;
  if (explicitReceivedAt && Number.isNaN(explicitReceivedAt.getTime())) {
    throw new UnprocessableEntityError("Invalid receivedAt timestamp.");
  }

  const normalizedItems: NormalizedReceiptLine[] = input.items.map(
    (item, idx) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: validateExpiresAt(item.expiresAt),
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: item.currency ? normalizeCurrency(item.currency) : undefined,
      sortOrder: idx,
    }),
  );

  const requestHash = trimmedKey ? computeCreateRequestHash(input) : null;
  const legacyRequestHash = trimmedKey
    ? computeLegacyCreateRequestHash(input)
    : null;

  return db.transaction(async (tx) => {
    if (trimmedKey) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`delivery_idem:${auth.accountId}:${trimmedKey}`}))`,
      );

      const [existingByKey] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.accountId, auth.accountId),
            eq(deliveries.idempotencyKey, trimmedKey),
          ),
        )
        .limit(1);

      if (existingByKey) {
        const hashMatches =
          existingByKey.requestHash === requestHash ||
          (legacyRequestHash !== null &&
            existingByKey.requestHash === legacyRequestHash);
        if (!hashMatches) {
          throw new ConflictError(
            "Idempotency-Key was already used with a different delivery payload.",
          );
        }
        return hydrateDeliveryDetailInTx(tx, auth.accountId, existingByKey);
      }
    }

    const now = new Date();
    const variantIds = normalizedItems.map((item) => item.variantId);
    const variantsMap = await lockAndValidateStandardVariantsInTx(
      tx,
      auth.accountId,
      variantIds,
    );

    if (isDraft) {
      const plannedAt = explicitPlannedAt ?? now;
      const draftNumber = await generateNextDraftDeliveryNumberInTx(
        tx,
        auth.accountId,
        plannedAt,
      );

      const [createdDraft] = await tx
        .insert(deliveries)
        .values({
          accountId: auth.accountId,
          status: DeliveryStatus.DRAFT,
          number: draftNumber,
          supplierName: normalizeOptionalText(input.supplierName),
          externalDocumentNumber: normalizeOptionalText(
            input.externalDocumentNumber,
          ),
          plannedAt,
          receivedAt: null,
          notes: normalizeOptionalText(input.notes),
          createdByUserId: auth.actorType === "user" ? auth.actorId : null,
          idempotencyKey: trimmedKey,
          requestHash,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!createdDraft) {
        throw new Error("Failed to create planned delivery.");
      }

      for (const item of normalizedItems) {
        const variant = variantsMap.get(item.variantId);
        if (!variant) {
          throw new Error("Locked variant missing.");
        }
        await tx.insert(deliveryItems).values({
          accountId: auth.accountId,
          deliveryId: createdDraft.id,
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

      await tx.insert(auditLogs).values({
        accountId: auth.accountId,
        actorId: auth.actorId,
        actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        action: "delivery.draft_created",
        resource: "delivery",
        resourceId: createdDraft.id,
        changes: {
          number: draftNumber,
          status: DeliveryStatus.DRAFT,
          itemsCount: normalizedItems.length,
          totalQuantity: normalizedItems.reduce(
            (sum, item) => sum + item.quantity,
            0,
          ),
        },
      });

      return hydrateDeliveryDetailInTx(tx, auth.accountId, createdDraft);
    }

    const receivedAt = explicitReceivedAt ?? now;
    const shouldUpdatePrices = input.updateVariantPurchasePrices !== false;

    if (shouldUpdatePrices) {
      for (const item of normalizedItems) {
        if (item.unitPurchasePriceGross === null) {
          continue;
        }
        const variant = variantsMap.get(item.variantId);
        if (!variant) {
          continue;
        }
        const effectiveCurrency = (
          item.currency ?? variant.currency
        ).toUpperCase();
        const variantCurrency = variant.currency.toUpperCase();
        if (effectiveCurrency !== variantCurrency) {
          throw new UnprocessableEntityError(
            `Cannot update purchase price for ${variant.productName} (${variant.sku}): line currency ${effectiveCurrency} does not match variant currency ${variantCurrency}. Uncheck "Update product purchase prices" to record a foreign-currency receipt.`,
          );
        }
      }
    }

    const { levelsMap } = await ensureAndLockRevisionsAndLevelsInTx(
      tx,
      auth.accountId,
      variantIds,
      now,
    );

    const number = await generateNextDeliveryNumberInTx(
      tx,
      auth.accountId,
      receivedAt,
    );

    const [createdDelivery] = await tx
      .insert(deliveries)
      .values({
        accountId: auth.accountId,
        number,
        supplierName: normalizeOptionalText(input.supplierName),
        externalDocumentNumber: normalizeOptionalText(
          input.externalDocumentNumber,
        ),
        receivedAt,
        notes: normalizeOptionalText(input.notes),
        createdByUserId: auth.actorType === "user" ? auth.actorId : null,
        idempotencyKey: trimmedKey,
        requestHash,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!createdDelivery) {
      throw new Error("Failed to create delivery.");
    }

    await applyReceivedItemsInTx(tx, {
      auth,
      deliveryId: createdDelivery.id,
      number,
      movementReason: `Delivery ${number}`,
      receivedAt,
      now,
      shouldUpdatePrices,
      normalizedItems,
      variantsMap,
      levelsMap,
    });

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "delivery.created",
      resource: "delivery",
      resourceId: createdDelivery.id,
      changes: {
        number,
        itemsCount: normalizedItems.length,
        totalQuantity: normalizedItems.reduce(
          (sum, item) => sum + item.quantity,
          0,
        ),
      },
    });

    return hydrateDeliveryDetailInTx(tx, auth.accountId, createdDelivery);
  });
}

export async function receiveDeliveryOperation(
  db: DbClient,
  auth: AuthContext,
  deliveryId: string,
  input: ReceiveDeliveryRequest,
  idempotencyKey?: string,
): Promise<DeliveryDetail> {
  const expectedUpdatedAt = new Date(input.expectedUpdatedAt);
  if (Number.isNaN(expectedUpdatedAt.getTime())) {
    throw new UnprocessableEntityError("Invalid expectedUpdatedAt timestamp.");
  }
  const explicitReceivedAt = input.receivedAt
    ? new Date(input.receivedAt)
    : null;
  if (explicitReceivedAt && Number.isNaN(explicitReceivedAt.getTime())) {
    throw new UnprocessableEntityError("Invalid receivedAt timestamp.");
  }

  const normalizedItems: NormalizedReceiptLine[] = input.items.map(
    (item, idx) => ({
      id: item.id,
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: validateExpiresAt(item.expiresAt),
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: item.currency ? normalizeCurrency(item.currency) : undefined,
      sortOrder: idx,
    }),
  );

  const trimmedReceiveKey = idempotencyKey?.trim() || null;
  const receiveRequestHash = trimmedReceiveKey
    ? computeReceiveRequestHash(deliveryId, input)
    : null;

  return db.transaction(async (tx) => {
    if (trimmedReceiveKey) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`delivery_receive:${auth.accountId}:${trimmedReceiveKey}`}))`,
      );

      const [existingByReceiveKey] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.accountId, auth.accountId),
            eq(deliveries.receiveIdempotencyKey, trimmedReceiveKey),
          ),
        )
        .limit(1);

      if (existingByReceiveKey) {
        if (
          existingByReceiveKey.id !== deliveryId ||
          existingByReceiveKey.receiveRequestHash !== receiveRequestHash
        ) {
          throw new ConflictError(
            "Idempotency-Key was already used with a different delivery receipt payload.",
          );
        }
        return hydrateDeliveryDetailInTx(
          tx,
          auth.accountId,
          existingByReceiveKey,
        );
      }
    }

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

    if (existingDelivery.status !== DeliveryStatus.DRAFT) {
      throw new ConflictError(
        "This delivery has already been received into storage.",
      );
    }

    if (existingDelivery.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new ConflictError(
        "Delivery was modified by another user. Reload and try again.",
      );
    }

    const existingItems = await tx
      .select()
      .from(deliveryItems)
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          eq(deliveryItems.deliveryId, existingDelivery.id),
        ),
      );

    const now = new Date();
    const receivedAt = explicitReceivedAt ?? now;
    const variantIds = normalizedItems.map((item) => item.variantId);
    const variantsMap = await lockAndValidateStandardVariantsInTx(
      tx,
      auth.accountId,
      variantIds,
    );
    const shouldUpdatePrices = input.updateVariantPurchasePrices !== false;

    if (shouldUpdatePrices) {
      for (const item of normalizedItems) {
        if (item.unitPurchasePriceGross === null) {
          continue;
        }
        const variant = variantsMap.get(item.variantId);
        if (!variant) {
          continue;
        }
        const effectiveCurrency = (
          item.currency ?? variant.currency
        ).toUpperCase();
        if (effectiveCurrency !== variant.currency.toUpperCase()) {
          throw new UnprocessableEntityError(
            `Cannot update purchase price for ${variant.productName} (${variant.sku}): line currency ${effectiveCurrency} does not match variant currency ${variant.currency.toUpperCase()}.`,
          );
        }
      }
    }

    const { levelsMap } = await ensureAndLockRevisionsAndLevelsInTx(
      tx,
      auth.accountId,
      variantIds,
      now,
    );

    const officialNumber = await generateNextDeliveryNumberInTx(
      tx,
      auth.accountId,
      receivedAt,
    );

    const [receivedDelivery] = await tx
      .update(deliveries)
      .set({
        status: DeliveryStatus.RECEIVED,
        plannedNumber: existingDelivery.number,
        number: officialNumber,
        ...(trimmedReceiveKey
          ? {
              receiveIdempotencyKey: trimmedReceiveKey,
              receiveRequestHash,
            }
          : {}),
        supplierName:
          input.supplierName !== undefined
            ? normalizeOptionalText(input.supplierName)
            : existingDelivery.supplierName,
        externalDocumentNumber:
          input.externalDocumentNumber !== undefined
            ? normalizeOptionalText(input.externalDocumentNumber)
            : existingDelivery.externalDocumentNumber,
        receivedAt,
        notes:
          input.notes !== undefined
            ? normalizeOptionalText(input.notes)
            : existingDelivery.notes,
        updatedAt: now,
      })
      .where(eq(deliveries.id, existingDelivery.id))
      .returning();

    if (!receivedDelivery) {
      throw new Error("Failed to promote planned delivery to received.");
    }

    await tx
      .delete(deliveryItems)
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          eq(deliveryItems.deliveryId, existingDelivery.id),
        ),
      );

    await applyReceivedItemsInTx(tx, {
      auth,
      deliveryId: receivedDelivery.id,
      number: officialNumber,
      movementReason: `Delivery ${officialNumber} (from ${existingDelivery.number})`,
      receivedAt,
      now,
      shouldUpdatePrices,
      normalizedItems,
      variantsMap,
      levelsMap,
    });

    if (input.splitRemainingToDraft) {
      const orderedOrigLines = [...existingItems]
        .sort((a, b) =>
          a.sortOrder !== b.sortOrder
            ? a.sortOrder - b.sortOrder
            : a.id.localeCompare(b.id),
        )
        .map((orig) => ({
          id: orig.id,
          variantId: orig.variantId,
          remaining: orig.quantity,
          expiresAt: orig.expiresAt,
          unitPurchasePriceGross: orig.unitPurchasePriceGross,
          currency: orig.currency,
        }));

      const origById = new Map(orderedOrigLines.map((line) => [line.id, line]));
      const unmatchedConfirmed: Array<{
        variantId: string;
        quantity: number;
      }> = [];

      for (const item of normalizedItems) {
        const matchedOrig = item.id ? origById.get(item.id) : undefined;
        if (matchedOrig && matchedOrig.variantId === item.variantId) {
          matchedOrig.remaining = Math.max(
            0,
            matchedOrig.remaining - item.quantity,
          );
        } else {
          unmatchedConfirmed.push({
            variantId: item.variantId,
            quantity: item.quantity,
          });
        }
      }

      for (const item of unmatchedConfirmed) {
        let toDeduct = item.quantity;
        for (const orig of orderedOrigLines) {
          if (toDeduct <= 0) break;
          if (orig.variantId !== item.variantId || orig.remaining <= 0) {
            continue;
          }
          const taken = Math.min(orig.remaining, toDeduct);
          orig.remaining -= taken;
          toDeduct -= taken;
        }
      }

      const remainderItems = orderedOrigLines.filter(
        (line) => line.remaining > 0,
      );

      if (remainderItems.length > 0) {
        const plannedAt = existingDelivery.plannedAt ?? now;
        const remainderNumber = await generateNextDraftDeliveryNumberInTx(
          tx,
          auth.accountId,
          plannedAt,
        );
        const [remainderDraft] = await tx
          .insert(deliveries)
          .values({
            accountId: auth.accountId,
            status: DeliveryStatus.DRAFT,
            number: remainderNumber,
            supplierName: receivedDelivery.supplierName,
            externalDocumentNumber: receivedDelivery.externalDocumentNumber,
            plannedAt,
            receivedAt: null,
            notes: `Remainder from ${existingDelivery.number}`,
            createdByUserId: auth.actorType === "user" ? auth.actorId : null,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        if (remainderDraft) {
          for (let idx = 0; idx < remainderItems.length; idx += 1) {
            const rem = remainderItems[idx];
            if (!rem) continue;
            await tx.insert(deliveryItems).values({
              accountId: auth.accountId,
              deliveryId: remainderDraft.id,
              variantId: rem.variantId,
              lotId: null,
              quantity: rem.remaining,
              expiresAt: rem.expiresAt,
              unitPurchasePriceGross: rem.unitPurchasePriceGross,
              currency: rem.currency,
              sortOrder: idx,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }
    }

    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "delivery.received",
      resource: "delivery",
      resourceId: receivedDelivery.id,
      changes: {
        plannedNumber: existingDelivery.number,
        number: officialNumber,
        itemsCount: normalizedItems.length,
        totalQuantity: normalizedItems.reduce(
          (sum, item) => sum + item.quantity,
          0,
        ),
        splitRemainingToDraft: Boolean(input.splitRemainingToDraft),
      },
    });

    return hydrateDeliveryDetailInTx(tx, auth.accountId, receivedDelivery);
  });
}
