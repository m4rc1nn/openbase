import { exists, ne } from "drizzle-orm";
import {
  and,
  asc,
  deliveries,
  deliveryItems,
  desc,
  eq,
  ilike,
  inArray,
  inventoryLevels,
  inventoryLots,
  isNotNull,
  isNull,
  lt,
  or,
  products,
  productVariants,
  sql,
  type DbClient,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  computeSellableStock,
  DeliveryStatus,
  ProductStatus,
  ProductVariantKind,
  type DeliveriesQuery,
  type DeliveryDetail,
  type DeliveryPrefillQuery,
  type DeliveryPrefillResponse,
  type DeliveryPrefillVariant,
  type DeliveryPreviewItem,
  type DeliverySummary,
  type DeliverySuppliersResponse,
  type ListDeliveriesResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { escapeLikePattern } from "../../lib/sql";
import {
  computeDeliveryPurchaseTotal,
  decodeDeliveryCursor,
  effectiveDeliveryDateSql,
  encodeDeliveryCursor,
  MAX_PREVIEW_ITEMS,
  parseUuidList,
} from "./helpers";
import { hydrateDeliveryDetailInTx } from "./tx-helpers";

export async function listDeliveriesOperation(
  db: DbClient,
  auth: AuthContext,
  query: DeliveriesQuery,
): Promise<ListDeliveriesResponse> {
  const limit = query.limit ?? 50;
  const conditions: SQL[] = [
    eq(deliveries.accountId, auth.accountId),
    isNull(deliveries.deletedAt),
  ];

  if (query.status) {
    conditions.push(eq(deliveries.status, query.status));
  }

  if (query.supplierName?.trim()) {
    conditions.push(
      ilike(
        deliveries.supplierName,
        `%${escapeLikePattern(query.supplierName.trim())}%`,
      ),
    );
  }

  if (query.receivedFrom) {
    const fromDate = new Date(query.receivedFrom);
    if (Number.isNaN(fromDate.getTime())) {
      throw new UnprocessableEntityError("Invalid receivedFrom timestamp.");
    }
    conditions.push(
      sql`${effectiveDeliveryDateSql} >= ${fromDate.toISOString()}::timestamptz`,
    );
  }

  if (query.receivedTo) {
    const toDate = new Date(query.receivedTo);
    if (Number.isNaN(toDate.getTime())) {
      throw new UnprocessableEntityError("Invalid receivedTo timestamp.");
    }
    conditions.push(
      sql`${effectiveDeliveryDateSql} <= ${toDate.toISOString()}::timestamptz`,
    );
  }

  if (query.variantId) {
    conditions.push(
      exists(
        db
          .select({ id: deliveryItems.id })
          .from(deliveryItems)
          .where(
            and(
              eq(deliveryItems.accountId, deliveries.accountId),
              eq(deliveryItems.deliveryId, deliveries.id),
              eq(deliveryItems.variantId, query.variantId),
            ),
          ),
      ),
    );
  }

  if (query.search?.trim()) {
    const pattern = `%${escapeLikePattern(query.search.trim())}%`;
    const itemMatch = exists(
      db
        .select({ id: deliveryItems.id })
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
        .where(
          and(
            eq(deliveryItems.accountId, deliveries.accountId),
            eq(deliveryItems.deliveryId, deliveries.id),
            or(
              ilike(products.name, pattern),
              ilike(productVariants.name, pattern),
              ilike(productVariants.sku, pattern),
              ilike(productVariants.ean, pattern),
            ),
          ),
        ),
    );
    const searchCond = or(
      ilike(deliveries.number, pattern),
      ilike(deliveries.supplierName, pattern),
      ilike(deliveries.externalDocumentNumber, pattern),
      itemMatch,
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  const baseConditions = [...conditions];

  if (query.cursor) {
    const decoded = decodeDeliveryCursor(query.cursor);
    if (!decoded) {
      throw new UnprocessableEntityError("Invalid pagination cursor.");
    }
    const cursorIso = new Date(decoded.receivedAt).toISOString();
    const cursorCond = or(
      sql`${effectiveDeliveryDateSql} < ${cursorIso}::timestamptz`,
      and(
        sql`${effectiveDeliveryDateSql} = ${cursorIso}::timestamptz`,
        lt(deliveries.id, decoded.id),
      ),
    );
    if (cursorCond) {
      conditions.push(cursorCond);
    }
  }

  const [rows, totalCountRow, countRows] = await Promise.all([
    db
      .select()
      .from(deliveries)
      .where(and(...conditions))
      .orderBy(desc(effectiveDeliveryDateSql), desc(deliveries.id))
      .limit(limit + 1),
    !query.cursor
      ? db
          .select({ count: sql<number>`COUNT(*)::integer` })
          .from(deliveries)
          .where(and(...baseConditions))
          .then((res) => res[0]?.count ?? 0)
      : Promise.resolve(undefined),
    !query.cursor
      ? db
          .select({
            status: deliveries.status,
            count: sql<number>`COUNT(*)::integer`,
          })
          .from(deliveries)
          .where(
            and(
              eq(deliveries.accountId, auth.accountId),
              isNull(deliveries.deletedAt),
            ),
          )
          .groupBy(deliveries.status)
      : Promise.resolve(undefined),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const deliveryIds = pageRows.map((row) => row.id);

  const itemsByDeliveryId = new Map<
    string,
    Array<{
      quantity: number;
      consumed: number;
      unitPurchasePriceGross: string | null;
      currency: string;
      productName: string;
      variantName: string;
      sku: string;
      imageUrl: string | null;
    }>
  >();

  if (deliveryIds.length > 0) {
    const itemRows = await db
      .select({
        deliveryId: deliveryItems.deliveryId,
        quantity: deliveryItems.quantity,
        unitPurchasePriceGross: deliveryItems.unitPurchasePriceGross,
        currency: deliveryItems.currency,
        productName: products.name,
        productImageUrl: products.imageUrl,
        variantName: productVariants.name,
        sku: productVariants.sku,
        variantImageUrl: productVariants.imageUrl,
        lotInitialQuantity: inventoryLots.initialQuantity,
        lotRemainingQuantity: inventoryLots.remainingQuantity,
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
      .where(
        and(
          eq(deliveryItems.accountId, auth.accountId),
          inArray(deliveryItems.deliveryId, deliveryIds),
        ),
      )
      .orderBy(asc(deliveryItems.sortOrder), asc(deliveryItems.createdAt));

    for (const row of itemRows) {
      const list = itemsByDeliveryId.get(row.deliveryId) ?? [];
      const hasLot =
        row.lotInitialQuantity !== null && row.lotRemainingQuantity !== null;
      const remaining = hasLot ? (row.lotRemainingQuantity ?? 0) : 0;
      const initial = hasLot ? (row.lotInitialQuantity ?? 0) : 0;
      list.push({
        quantity: row.quantity,
        consumed: hasLot ? Math.max(0, initial - remaining) : 0,
        unitPurchasePriceGross: row.unitPurchasePriceGross,
        currency: row.currency,
        productName: row.productName,
        variantName: row.variantName,
        sku: row.sku,
        imageUrl: row.variantImageUrl ?? row.productImageUrl ?? null,
      });
      itemsByDeliveryId.set(row.deliveryId, list);
    }
  }

  const data: DeliverySummary[] = pageRows.map((row) => {
    const list = itemsByDeliveryId.get(row.id) ?? [];
    let totalQuantity = 0;
    let consumedQuantity = 0;
    for (const item of list) {
      totalQuantity += item.quantity;
      consumedQuantity += item.consumed;
    }
    const totals = computeDeliveryPurchaseTotal(list);
    const previewItems: DeliveryPreviewItem[] = list
      .slice(0, MAX_PREVIEW_ITEMS)
      .map((item) => ({
        productName: item.productName,
        variantName: item.variantName,
        sku: item.sku,
        imageUrl: item.imageUrl,
        quantity: item.quantity,
      }));

    return {
      id: row.id,
      accountId: row.accountId,
      status:
        row.status === DeliveryStatus.DRAFT
          ? DeliveryStatus.DRAFT
          : DeliveryStatus.RECEIVED,
      number: row.number,
      plannedNumber: row.plannedNumber ?? null,
      supplierName: row.supplierName,
      externalDocumentNumber: row.externalDocumentNumber,
      plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
      receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
      notes: row.notes,
      itemsCount: list.length,
      totalQuantity,
      consumedQuantity,
      totalPurchaseGross: totals.totalPurchaseGross,
      currency: totals.currency,
      previewItems,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeDeliveryCursor({
          receivedAt: (
            lastRow.receivedAt ??
            lastRow.plannedAt ??
            lastRow.createdAt
          ).toISOString(),
          id: lastRow.id,
        })
      : null;

  const counts = countRows
    ? (() => {
        let draft = 0;
        let received = 0;
        for (const c of countRows) {
          if (c.status === DeliveryStatus.DRAFT) {
            draft = Number(c.count) || 0;
          } else {
            received += Number(c.count) || 0;
          }
        }
        return { all: draft + received, draft, received };
      })()
    : undefined;

  return {
    data,
    pageInfo: {
      hasMore,
      nextCursor,
      limit,
      ...(totalCountRow !== undefined ? { totalCount: totalCountRow } : {}),
    },
    ...(counts ? { counts } : {}),
  };
}

export async function listSuppliersOperation(
  db: DbClient,
  auth: AuthContext,
): Promise<DeliverySuppliersResponse> {
  const rows = await db
    .selectDistinct({ supplierName: deliveries.supplierName })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.accountId, auth.accountId),
        isNull(deliveries.deletedAt),
        isNotNull(deliveries.supplierName),
        ne(deliveries.supplierName, ""),
      ),
    )
    .orderBy(asc(deliveries.supplierName))
    .limit(50);

  const names: string[] = [];
  for (const row of rows) {
    if (row.supplierName) {
      names.push(row.supplierName);
    }
  }
  return { data: names };
}

export async function prefillVariantsOperation(
  db: DbClient,
  auth: AuthContext,
  query: DeliveryPrefillQuery,
): Promise<DeliveryPrefillResponse> {
  const productIds = parseUuidList(query.productIds);
  const variantIds = parseUuidList(query.variantIds);
  if (productIds.length === 0 && variantIds.length === 0) {
    return { data: [] };
  }

  const matchClauses: SQL[] = [];
  if (productIds.length > 0) {
    matchClauses.push(inArray(productVariants.productId, productIds));
  }
  if (variantIds.length > 0) {
    matchClauses.push(inArray(productVariants.id, variantIds));
  }
  const matchCond = or(...matchClauses);

  const rows = await db
    .select({
      variantId: productVariants.id,
      productId: products.id,
      productName: products.name,
      productImageUrl: products.imageUrl,
      variantName: productVariants.name,
      sku: productVariants.sku,
      ean: productVariants.ean,
      variantImageUrl: productVariants.imageUrl,
      purchasePriceGross: productVariants.purchasePriceGross,
      currency: productVariants.currency,
      onHand: inventoryLevels.onHand,
      reserved: inventoryLevels.reserved,
      safetyStock: inventoryLevels.safetyStock,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.accountId, productVariants.accountId),
        eq(products.id, productVariants.productId),
        eq(products.status, ProductStatus.ACTIVE),
        isNull(products.deletedAt),
      ),
    )
    .leftJoin(
      inventoryLevels,
      and(
        eq(inventoryLevels.accountId, productVariants.accountId),
        eq(inventoryLevels.variantId, productVariants.id),
      ),
    )
    .where(
      and(
        eq(productVariants.accountId, auth.accountId),
        eq(productVariants.kind, ProductVariantKind.STANDARD),
        isNull(productVariants.deletedAt),
        ...(matchCond ? [matchCond] : []),
      ),
    )
    .orderBy(asc(products.name), asc(productVariants.sku));

  const data: DeliveryPrefillVariant[] = rows.map((row) => {
    const onHand = row.onHand ?? 0;
    const reserved = row.reserved ?? 0;
    const safetyStock = row.safetyStock ?? 0;
    return {
      variantId: row.variantId,
      productId: row.productId,
      productName: row.productName,
      variantName: row.variantName,
      sku: row.sku,
      ean: row.ean,
      imageUrl: row.variantImageUrl ?? row.productImageUrl ?? null,
      onHand,
      reserved,
      sellable: computeSellableStock(onHand, reserved, safetyStock),
      purchasePriceGross: row.purchasePriceGross,
      currency: row.currency,
    };
  });

  return { data };
}

export async function getDeliveryOperation(
  db: DbClient,
  auth: AuthContext,
  deliveryId: string,
): Promise<DeliveryDetail> {
  const [deliveryRow] = await db
    .select()
    .from(deliveries)
    .where(
      and(
        eq(deliveries.accountId, auth.accountId),
        eq(deliveries.id, deliveryId),
        isNull(deliveries.deletedAt),
      ),
    )
    .limit(1);

  if (!deliveryRow) {
    throw new NotFoundError(`Delivery '${deliveryId}' not found.`);
  }

  return hydrateDeliveryDetailInTx(db, auth.accountId, deliveryRow);
}
