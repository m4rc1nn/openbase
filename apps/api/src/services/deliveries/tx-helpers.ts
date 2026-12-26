import {
  and,
  asc,
  deliveries,
  deliveryItems,
  eq,
  inArray,
  inventoryLevels,
  inventoryLots,
  isNull,
  or,
  products,
  productVariants,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import {
  DeliveryStatus,
  ProductVariantKind,
  type DeliveryDetail,
  type DeliveryItem,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { computeDeliveryPurchaseTotal } from "./helpers";

export async function generateNextDeliveryNumberInTx(
  tx: DbExecutor,
  accountId: string,
  receivedAt: Date,
): Promise<string> {
  const year = receivedAt.getUTCFullYear();
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`delivery_num:${accountId}:${year}`}))`,
  );

  const prefix = `PZ/${year}/`;
  const regexPattern = `^PZ/${year}/[0-9]+$`;
  const [maxRow] = await tx
    .select({
      maxSeq: sql<
        number | null
      >`MAX(CAST(substring(${deliveries.number} from CAST(${prefix.length + 1} AS integer)) AS integer))`,
    })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.accountId, accountId),
        sql`${deliveries.number} ~ ${regexPattern}`,
      ),
    );

  const nextSeq = (maxRow?.maxSeq ?? 0) + 1;

  return `${prefix}${String(nextSeq).padStart(4, "0")}`;
}

export async function generateNextDraftDeliveryNumberInTx(
  tx: DbExecutor,
  accountId: string,
  plannedAt: Date,
): Promise<string> {
  const year = plannedAt.getUTCFullYear();
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`delivery_draft_num:${accountId}:${year}`}))`,
  );

  const prefix = `ZD/${year}/`;
  const regexPattern = `^ZD/${year}/[0-9]+$`;
  const [maxRow] = await tx
    .select({
      maxSeq: sql<
        number | null
      >`MAX(GREATEST(CASE WHEN ${deliveries.number} ~ ${regexPattern} THEN CAST(substring(${deliveries.number} from CAST(${prefix.length + 1} AS integer)) AS integer) ELSE 0 END, CASE WHEN ${deliveries.plannedNumber} ~ ${regexPattern} THEN CAST(substring(${deliveries.plannedNumber} from CAST(${prefix.length + 1} AS integer)) AS integer) ELSE 0 END))`,
    })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.accountId, accountId),
        or(
          sql`${deliveries.number} ~ ${regexPattern}`,
          sql`${deliveries.plannedNumber} ~ ${regexPattern}`,
        ),
      ),
    );

  const nextSeq = (maxRow?.maxSeq ?? 0) + 1;

  return `${prefix}${String(nextSeq).padStart(4, "0")}`;
}

export interface LockedStandardVariant {
  id: string;
  sku: string;
  name: string;
  kind: string;
  productName: string;
  currency: string;
}

export async function lockAndValidateStandardVariantsInTx(
  tx: DbExecutor,
  accountId: string,
  variantIds: readonly string[],
): Promise<Map<string, LockedStandardVariant>> {
  const sortedIds = Array.from(new Set(variantIds)).sort((a, b) =>
    a.localeCompare(b),
  );
  if (sortedIds.length === 0) {
    return new Map();
  }

  const rows = await tx
    .select({
      id: productVariants.id,
      sku: productVariants.sku,
      name: productVariants.name,
      kind: productVariants.kind,
      currency: productVariants.currency,
      productName: products.name,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.accountId, productVariants.accountId),
        eq(products.id, productVariants.productId),
        isNull(products.deletedAt),
      ),
    )
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.id, sortedIds),
        isNull(productVariants.deletedAt),
      ),
    )
    .orderBy(asc(productVariants.id))
    .for("update");

  const map = new Map<string, LockedStandardVariant>();
  for (const row of rows) {
    if (row.kind === ProductVariantKind.BUNDLE) {
      throw new UnprocessableEntityError(
        `Set '${row.productName}' (${row.sku}) cannot be received in a delivery. Receive its physical component products instead.`,
      );
    }
    map.set(row.id, row);
  }

  for (const id of sortedIds) {
    if (!map.has(id)) {
      throw new NotFoundError(`Product variant '${id}' not found.`);
    }
  }

  return map;
}

export async function ensureAndLockRevisionsAndLevelsInTx(
  tx: DbExecutor,
  accountId: string,
  variantIds: readonly string[],
  now: Date,
): Promise<{
  revisionsMap: Map<string, number>;
  levelsMap: Map<string, typeof inventoryLevels.$inferSelect>;
}> {
  const sortedIds = Array.from(new Set(variantIds)).sort((a, b) =>
    a.localeCompare(b),
  );
  if (sortedIds.length === 0) {
    return { revisionsMap: new Map(), levelsMap: new Map() };
  }

  await tx
    .insert(variantInventoryRevisions)
    .values(
      sortedIds.map((variantId) => ({
        accountId,
        variantId,
        revision: 0,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing({
      target: [
        variantInventoryRevisions.accountId,
        variantInventoryRevisions.variantId,
      ],
    });

  await tx
    .insert(inventoryLevels)
    .values(
      sortedIds.map((variantId) => ({
        accountId,
        variantId,
        onHand: 0,
        reserved: 0,
        safetyStock: 0,
        stockVersion: 0,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing({
      target: [inventoryLevels.accountId, inventoryLevels.variantId],
    });

  const lockedRevisions = await tx
    .select({
      variantId: variantInventoryRevisions.variantId,
      revision: variantInventoryRevisions.revision,
    })
    .from(variantInventoryRevisions)
    .where(
      and(
        eq(variantInventoryRevisions.accountId, accountId),
        inArray(variantInventoryRevisions.variantId, sortedIds),
      ),
    )
    .orderBy(asc(variantInventoryRevisions.variantId))
    .for("update");

  const revisionsMap = new Map<string, number>();
  for (const rev of lockedRevisions) {
    revisionsMap.set(rev.variantId, rev.revision);
  }

  const lockedLevels = await tx
    .select()
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        inArray(inventoryLevels.variantId, sortedIds),
      ),
    )
    .orderBy(asc(inventoryLevels.variantId))
    .for("update");

  const levelsMap = new Map<string, typeof inventoryLevels.$inferSelect>();
  for (const lvl of lockedLevels) {
    levelsMap.set(lvl.variantId, lvl);
  }
  return { revisionsMap, levelsMap };
}

export async function hydrateDeliveryDetailInTx(
  dbOrTx: DbClient | DbExecutor,
  accountId: string,
  deliveryRow: typeof deliveries.$inferSelect,
): Promise<DeliveryDetail> {
  const rows = await dbOrTx
    .select({
      item: deliveryItems,
      productId: products.id,
      productName: products.name,
      productImageUrl: products.imageUrl,
      variantName: productVariants.name,
      sku: productVariants.sku,
      ean: productVariants.ean,
      variantImageUrl: productVariants.imageUrl,
      lotInitialQuantity: inventoryLots.initialQuantity,
      lotRemainingQuantity: inventoryLots.remainingQuantity,
      levelOnHand: inventoryLevels.onHand,
    })
    .from(deliveryItems)
    .innerJoin(
      productVariants,
      and(
        eq(productVariants.accountId, deliveryItems.accountId),
        eq(productVariants.id, deliveryItems.variantId),
      ),
    )
    .innerJoin(
      products,
      and(
        eq(products.accountId, productVariants.accountId),
        eq(products.id, productVariants.productId),
      ),
    )
    .leftJoin(
      inventoryLots,
      and(
        eq(inventoryLots.accountId, deliveryItems.accountId),
        eq(inventoryLots.id, deliveryItems.lotId),
      ),
    )
    .leftJoin(
      inventoryLevels,
      and(
        eq(inventoryLevels.accountId, deliveryItems.accountId),
        eq(inventoryLevels.variantId, deliveryItems.variantId),
      ),
    )
    .where(
      and(
        eq(deliveryItems.accountId, accountId),
        eq(deliveryItems.deliveryId, deliveryRow.id),
      ),
    )
    .orderBy(asc(deliveryItems.sortOrder), asc(deliveryItems.createdAt));

  let totalQuantity = 0;
  let consumedQuantity = 0;

  const items: DeliveryItem[] = rows.map((row) => {
    const hasLot =
      row.lotInitialQuantity !== null && row.lotRemainingQuantity !== null;
    const remainingQuantity = hasLot ? (row.lotRemainingQuantity ?? 0) : 0;
    const initialQuantity = hasLot ? (row.lotInitialQuantity ?? 0) : 0;
    const consumed = hasLot
      ? Math.max(0, initialQuantity - remainingQuantity)
      : 0;

    totalQuantity += row.item.quantity;
    consumedQuantity += consumed;

    return {
      id: row.item.id,
      deliveryId: row.item.deliveryId,
      variantId: row.item.variantId,
      productId: row.productId,
      productName: row.productName,
      variantName: row.variantName,
      sku: row.sku,
      ean: row.ean,
      imageUrl: row.variantImageUrl ?? row.productImageUrl ?? null,
      lotId: row.item.lotId,
      quantity: row.item.quantity,
      consumedQuantity: consumed,
      remainingQuantity,
      currentOnHand: row.levelOnHand ?? 0,
      expiresAt: row.item.expiresAt ?? null,
      unitPurchasePriceGross: row.item.unitPurchasePriceGross,
      currency: row.item.currency,
      sortOrder: row.item.sortOrder,
      createdAt: row.item.createdAt.toISOString(),
      updatedAt: row.item.updatedAt.toISOString(),
    };
  });

  const totals = computeDeliveryPurchaseTotal(items);

  return {
    id: deliveryRow.id,
    accountId: deliveryRow.accountId,
    status:
      deliveryRow.status === DeliveryStatus.DRAFT
        ? DeliveryStatus.DRAFT
        : DeliveryStatus.RECEIVED,
    number: deliveryRow.number,
    plannedNumber: deliveryRow.plannedNumber ?? null,
    supplierName: deliveryRow.supplierName,
    externalDocumentNumber: deliveryRow.externalDocumentNumber,
    plannedAt: deliveryRow.plannedAt
      ? deliveryRow.plannedAt.toISOString()
      : null,
    receivedAt: deliveryRow.receivedAt
      ? deliveryRow.receivedAt.toISOString()
      : null,
    notes: deliveryRow.notes,
    itemsCount: items.length,
    totalQuantity,
    consumedQuantity,
    totalPurchaseGross: totals.totalPurchaseGross,
    currency: totals.currency,
    items,
    createdAt: deliveryRow.createdAt.toISOString(),
    updatedAt: deliveryRow.updatedAt.toISOString(),
  };
}
