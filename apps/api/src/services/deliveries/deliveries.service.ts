import { createHash } from "node:crypto";
import { exists, ne } from "drizzle-orm";
import {
  and,
  asc,
  auditLogs,
  desc,
  eq,
  ilike,
  inArray,
  incrementVariantRevisionAndEnqueueSyncInTx,
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  isNotNull,
  isNull,
  lt,
  or,
  products,
  productVariants,
  deliveries,
  deliveryItems,
  sql,
  variantInventoryRevisions,
  type DbClient,
  type DbExecutor,
  type SQL,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  computeSellableStock,
  DeliveryStatus,
  InventoryMovementType,
  InventoryReferenceType,
  isValidIsoCalendarDate,
  ProductStatus,
  ProductVariantKind,
  toAuditActorType,
  type CreateDeliveryRequest,
  type DeliveriesQuery,
  type DeliveryDetail,
  type DeliveryItem,
  type DeliveryPrefillQuery,
  type DeliveryPrefillResponse,
  type DeliveryPrefillVariant,
  type DeliveryPreviewItem,
  type DeliverySummary,
  type DeliverySuppliersResponse,
  type ListDeliveriesResponse,
  type ReceiveDeliveryRequest,
  type UpdateDeliveryRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { escapeLikePattern } from "../../lib/sql";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PREFILL_IDS = 100;
const MAX_PREVIEW_ITEMS = 4;
const OMITTED_RECEIVED_AT_MARKER = "__OMITTED__";

export interface DeliveriesService {
  listDeliveries(
    auth: AuthContext,
    query: DeliveriesQuery,
  ): Promise<ListDeliveriesResponse>;
  listSuppliers(auth: AuthContext): Promise<DeliverySuppliersResponse>;
  prefillVariants(
    auth: AuthContext,
    query: DeliveryPrefillQuery,
  ): Promise<DeliveryPrefillResponse>;
  getDelivery(auth: AuthContext, deliveryId: string): Promise<DeliveryDetail>;
  createDelivery(
    auth: AuthContext,
    input: CreateDeliveryRequest,
    idempotencyKey?: string,
  ): Promise<DeliveryDetail>;
  receiveDelivery(
    auth: AuthContext,
    deliveryId: string,
    input: ReceiveDeliveryRequest,
    idempotencyKey?: string,
  ): Promise<DeliveryDetail>;
  updateDelivery(
    auth: AuthContext,
    deliveryId: string,
    input: UpdateDeliveryRequest,
  ): Promise<DeliveryDetail>;
  deleteDelivery(auth: AuthContext, deliveryId: string): Promise<void>;
}

interface DeliveryCursorPayload {
  readonly receivedAt: string;
  readonly id: string;
}

function encodeDeliveryCursor(payload: DeliveryCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeDeliveryCursor(cursor: string): DeliveryCursorPayload | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "receivedAt" in parsed &&
      "id" in parsed &&
      typeof parsed.receivedAt === "string" &&
      typeof parsed.id === "string" &&
      UUID_PATTERN.test(parsed.id) &&
      !Number.isNaN(Date.parse(parsed.receivedAt))
    ) {
      return { receivedAt: parsed.receivedAt, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCurrency(value: string | undefined): string {
  const trimmed = value?.trim().toUpperCase();
  return trimmed && trimmed.length >= 3 ? trimmed : "PLN";
}

function formatPriceNumeric(value: number | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new UnprocessableEntityError(
      "Unit purchase price must be a non-negative number.",
    );
  }
  return value.toFixed(2);
}

function priceToCents(price: string): number | null {
  const num = Number(price);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100);
}

export function computeDeliveryPurchaseTotal(
  items: ReadonlyArray<{
    readonly quantity: number;
    readonly unitPurchasePriceGross: string | null;
    readonly currency: string;
  }>,
): { totalPurchaseGross: string | null; currency: string | null } {
  let hasPriced = false;
  let totalCents = 0;
  let detectedCurrency: string | null = null;
  let mixedCurrency = false;

  for (const item of items) {
    if (item.unitPurchasePriceGross === null) {
      continue;
    }
    const cents = priceToCents(item.unitPurchasePriceGross);
    if (cents === null) {
      continue;
    }
    hasPriced = true;
    const cur = item.currency.toUpperCase();
    if (detectedCurrency === null) {
      detectedCurrency = cur;
    } else if (detectedCurrency !== cur) {
      mixedCurrency = true;
    }
    totalCents += cents * item.quantity;
  }

  if (!hasPriced || mixedCurrency || detectedCurrency === null) {
    return {
      totalPurchaseGross: null,
      currency: mixedCurrency ? null : detectedCurrency,
    };
  }

  return {
    totalPurchaseGross: (totalCents / 100).toFixed(2),
    currency: detectedCurrency,
  };
}

function computeCreateRequestHash(input: CreateDeliveryRequest): string {
  const canonical = {
    status: input.status ?? DeliveryStatus.RECEIVED,
    supplierName: normalizeOptionalText(input.supplierName),
    externalDocumentNumber: normalizeOptionalText(input.externalDocumentNumber),
    plannedAt: input.plannedAt ? new Date(input.plannedAt).toISOString() : null,
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes: normalizeOptionalText(input.notes),
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    items: input.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: normalizeCurrency(item.currency),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function computeLegacyCreateRequestHash(
  input: CreateDeliveryRequest,
): string | null {
  if ((input.status ?? DeliveryStatus.RECEIVED) !== DeliveryStatus.RECEIVED) {
    return null;
  }
  if (input.plannedAt !== undefined && input.plannedAt !== null) {
    return null;
  }
  const canonical = {
    supplierName: normalizeOptionalText(input.supplierName),
    externalDocumentNumber: normalizeOptionalText(input.externalDocumentNumber),
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes: normalizeOptionalText(input.notes),
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    items: input.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: normalizeCurrency(item.currency),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function computeReceiveRequestHash(
  deliveryId: string,
  input: ReceiveDeliveryRequest,
): string {
  const canonical = {
    deliveryId,
    expectedUpdatedAt: new Date(input.expectedUpdatedAt).toISOString(),
    supplierName:
      input.supplierName !== undefined
        ? normalizeOptionalText(input.supplierName)
        : OMITTED_RECEIVED_AT_MARKER,
    externalDocumentNumber:
      input.externalDocumentNumber !== undefined
        ? normalizeOptionalText(input.externalDocumentNumber)
        : OMITTED_RECEIVED_AT_MARKER,
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes:
      input.notes !== undefined
        ? normalizeOptionalText(input.notes)
        : OMITTED_RECEIVED_AT_MARKER,
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    splitRemainingToDraft: Boolean(input.splitRemainingToDraft),
    items: input.items.map((item) => ({
      id: item.id ?? null,
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: item.currency ? normalizeCurrency(item.currency) : null,
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function parseUuidList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  const unique = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    if (!UUID_PATTERN.test(trimmed)) {
      throw new UnprocessableEntityError(`Invalid UUID '${trimmed}'.`);
    }
    unique.add(trimmed);
  }
  if (unique.size > MAX_PREFILL_IDS) {
    throw new UnprocessableEntityError(
      `At most ${MAX_PREFILL_IDS} IDs can be prefilled at once.`,
    );
  }
  return Array.from(unique);
}

function validateExpiresAt(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (!isValidIsoCalendarDate(trimmed)) {
    throw new UnprocessableEntityError(
      `Invalid expiry date '${trimmed}'. Expected YYYY-MM-DD.`,
    );
  }
  return trimmed;
}

async function generateNextDeliveryNumberInTx(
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
      >`MAX(CAST(substring(${deliveries.number} from ${prefix.length + 1}) AS integer))`,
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

async function generateNextDraftDeliveryNumberInTx(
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
      >`MAX(GREATEST(CASE WHEN ${deliveries.number} ~ ${regexPattern} THEN CAST(substring(${deliveries.number} from ${prefix.length + 1}) AS integer) ELSE 0 END, CASE WHEN ${deliveries.plannedNumber} ~ ${regexPattern} THEN CAST(substring(${deliveries.plannedNumber} from ${prefix.length + 1}) AS integer) ELSE 0 END))`,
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

const effectiveDeliveryDateSql = sql<Date>`COALESCE(${deliveries.receivedAt}, ${deliveries.plannedAt}, ${deliveries.createdAt})`;

async function lockAndValidateStandardVariantsInTx(
  tx: DbExecutor,
  accountId: string,
  variantIds: readonly string[],
): Promise<
  Map<
    string,
    {
      id: string;
      sku: string;
      name: string;
      kind: string;
      productName: string;
      currency: string;
    }
  >
> {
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

  const map = new Map<
    string,
    {
      id: string;
      sku: string;
      name: string;
      kind: string;
      productName: string;
      currency: string;
    }
  >();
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

async function ensureAndLockRevisionsAndLevelsInTx(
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

  // Initialize revision and level rows in the shared inventory lock order
  // (variant -> revision -> level -> lot), matching applyStockAdjustmentInTx.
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

async function hydrateDeliveryDetailInTx(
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

export function createDrizzleDeliveriesService(
  db: DbClient,
): DeliveriesService {
  return {
    async listDeliveries(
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
            row.lotInitialQuantity !== null &&
            row.lotRemainingQuantity !== null;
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
    },

    async listSuppliers(auth: AuthContext): Promise<DeliverySuppliersResponse> {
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
    },

    async prefillVariants(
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
    },

    async getDelivery(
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
    },

    async createDelivery(
      auth: AuthContext,
      input: CreateDeliveryRequest,
      idempotencyKey?: string,
    ): Promise<DeliveryDetail> {
      const targetStatus = input.status ?? DeliveryStatus.RECEIVED;
      const isDraft = targetStatus === DeliveryStatus.DRAFT;
      const explicitPlannedAt = input.plannedAt
        ? new Date(input.plannedAt)
        : null;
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

      const normalizedItems = input.items.map((item, idx) => ({
        variantId: item.variantId,
        quantity: item.quantity,
        expiresAt: validateExpiresAt(item.expiresAt),
        unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
        currency: item.currency ? normalizeCurrency(item.currency) : undefined,
        sortOrder: idx,
      }));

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

        const affectedVariantIds = Array.from(new Set(variantIds)).sort(
          (a, b) => a.localeCompare(b),
        );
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
              reason: `Delivery ${number}`,
              referenceType: InventoryReferenceType.DELIVERY,
              referenceId: createdDelivery.id,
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
            deliveryId: createdDelivery.id,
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
            latestPriceByVariant.set(
              item.variantId,
              item.unitPurchasePriceGross,
            );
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
    },

    async receiveDelivery(
      auth: AuthContext,
      deliveryId: string,
      input: ReceiveDeliveryRequest,
      idempotencyKey?: string,
    ): Promise<DeliveryDetail> {
      const expectedUpdatedAt = new Date(input.expectedUpdatedAt);
      if (Number.isNaN(expectedUpdatedAt.getTime())) {
        throw new UnprocessableEntityError(
          "Invalid expectedUpdatedAt timestamp.",
        );
      }
      const explicitReceivedAt = input.receivedAt
        ? new Date(input.receivedAt)
        : null;
      if (explicitReceivedAt && Number.isNaN(explicitReceivedAt.getTime())) {
        throw new UnprocessableEntityError("Invalid receivedAt timestamp.");
      }

      const normalizedItems = input.items.map((item, idx) => ({
        id: item.id,
        variantId: item.variantId,
        quantity: item.quantity,
        expiresAt: validateExpiresAt(item.expiresAt),
        unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
        currency: item.currency ? normalizeCurrency(item.currency) : undefined,
        sortOrder: idx,
      }));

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

        if (
          existingDelivery.updatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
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

        // Replace draft items with the confirmed received items + FEFO lots.
        await tx
          .delete(deliveryItems)
          .where(
            and(
              eq(deliveryItems.accountId, auth.accountId),
              eq(deliveryItems.deliveryId, existingDelivery.id),
            ),
          );

        const affectedVariantIds = Array.from(new Set(variantIds)).sort(
          (a, b) => a.localeCompare(b),
        );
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
              reason: `Delivery ${officialNumber} (from ${existingDelivery.number})`,
              referenceType: InventoryReferenceType.DELIVERY,
              referenceId: receivedDelivery.id,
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
            deliveryId: receivedDelivery.id,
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
            latestPriceByVariant.set(
              item.variantId,
              item.unitPurchasePriceGross,
            );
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

          const origById = new Map(
            orderedOrigLines.map((line) => [line.id, line]),
          );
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
    },

    async updateDelivery(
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

        if (
          existingDelivery.updatedAt.toISOString() !== input.expectedUpdatedAt
        ) {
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

        const existingById = new Map(
          existingItems.map((item) => [item.id, item]),
        );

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

        // Validate currency compatibility before any writes for lines requesting price sync.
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

        // Pre-validate net deltas and consumed floors before applying any writes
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
            const lot = existing.lotId
              ? lotsById.get(existing.lotId)
              : undefined;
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

        // Start with the current locked aggregate revision so zero-net-delta
        // movements still record an accurate revision without enqueuing sync.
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

        const applyExistingLineUpdate = async (
          item: (typeof normalizedItems)[number],
          existing: (typeof existingItems)[number],
          delta: number,
        ) => {
          const level = levelsMap.get(item.variantId);
          if (!level) {
            throw new Error("Locked inventory level missing.");
          }
          const lot = existing.lotId ? lotsById.get(existing.lotId) : undefined;

          if (lot) {
            const needsLotUpdate =
              delta !== 0 ||
              lot.expiresAt !== item.expiresAt ||
              receivedAtChanged;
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
        };

        // Phase A: Apply positive stock changes first (added lines, then increases)
        // so zero-net-delta edits never hit an intermediate negative onHand.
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

        for (const entry of existingUpdates) {
          await applyExistingLineUpdate(
            entry.item,
            entry.existing,
            entry.delta,
          );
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
    },

    async deleteDelivery(auth: AuthContext, deliveryId: string): Promise<void> {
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

        // Lock in shared inventory order: delivery -> variant -> revision -> level -> lot.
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
            resultingAggregateRevision:
              revisionByVariant.get(item.variantId) ?? 0,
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
    },
  };
}
