import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  computeBundleSellableStock,
  computeSellableStock,
  parseOrderItemBundleSnapshot,
  type BundleComponentSummary,
  type BundleStockBottleneck,
  type OrderItemBundleSnapshot,
} from "@openbase/contracts";
import { productBundleComponents } from "../schema/bundles";
import { inventoryLevels } from "../schema/inventory";
import { orderItems } from "../schema/order-items";
import { products, productVariants } from "../schema/products";
import {
  incrementVariantRevisionAndEnqueueSyncInTx,
  type DbExecutor,
  type InventoryOrderLineInput,
  type OrderInventoryWarning,
} from "./domain";

export interface RawBundleComponentRow {
  readonly bundleVariantId: string;
  readonly componentVariantId: string;
  readonly productId: string;
  readonly productName: string;
  readonly variantName: string;
  readonly sku: string;
  readonly ean: string | null;
  readonly imageUrl: string | null;
  readonly productImageUrl: string | null;
  readonly quantity: number;
  readonly sortOrder: number;
  readonly weightGrams: number | null;
  readonly purchasePriceGross: string | null;
  readonly currency: string;
}

export async function getBundleComponentsMapInTx(
  tx: Pick<DbExecutor, "select">,
  accountId: string,
  bundleVariantIds: readonly string[],
): Promise<Map<string, RawBundleComponentRow[]>> {
  const result = new Map<string, RawBundleComponentRow[]>();
  if (bundleVariantIds.length === 0) {
    return result;
  }

  const rows = await tx
    .select({
      bundleVariantId: productBundleComponents.bundleVariantId,
      componentVariantId: productBundleComponents.componentVariantId,
      productId: productVariants.productId,
      productName: products.name,
      variantName: productVariants.name,
      sku: productVariants.sku,
      ean: productVariants.ean,
      imageUrl: productVariants.imageUrl,
      productImageUrl: products.imageUrl,
      quantity: productBundleComponents.quantity,
      sortOrder: productBundleComponents.sortOrder,
      weightGrams: productVariants.weightGrams,
      purchasePriceGross: productVariants.purchasePriceGross,
      currency: productVariants.currency,
    })
    .from(productBundleComponents)
    .innerJoin(
      productVariants,
      and(
        eq(productVariants.accountId, productBundleComponents.accountId),
        eq(productVariants.id, productBundleComponents.componentVariantId),
        isNull(productVariants.deletedAt),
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
        eq(productBundleComponents.accountId, accountId),
        inArray(productBundleComponents.bundleVariantId, [...bundleVariantIds]),
      ),
    )
    .orderBy(
      asc(productBundleComponents.bundleVariantId),
      asc(productBundleComponents.sortOrder),
      asc(productBundleComponents.id),
    );

  for (const row of rows) {
    const list = result.get(row.bundleVariantId) ?? [];
    list.push(row);
    result.set(row.bundleVariantId, list);
  }

  return result;
}

export async function computeBundleSellableInTx(
  tx: Pick<DbExecutor, "select">,
  accountId: string,
  bundleVariantId: string,
): Promise<{
  readonly sellable: number;
  readonly bottleneck: BundleStockBottleneck | null;
  readonly components: BundleComponentSummary[];
}> {
  const componentsMap = await getBundleComponentsMapInTx(tx, accountId, [
    bundleVariantId,
  ]);
  const rawComponents = componentsMap.get(bundleVariantId) ?? [];

  if (rawComponents.length === 0) {
    return { sellable: 0, bottleneck: null, components: [] };
  }

  const componentVariantIds = rawComponents.map((c) => c.componentVariantId);
  const levelRows = await tx
    .select({
      variantId: inventoryLevels.variantId,
      onHand: inventoryLevels.onHand,
      reserved: inventoryLevels.reserved,
      safetyStock: inventoryLevels.safetyStock,
    })
    .from(inventoryLevels)
    .where(
      and(
        eq(inventoryLevels.accountId, accountId),
        inArray(inventoryLevels.variantId, componentVariantIds),
      ),
    );

  const sellableByVariant = new Map<string, number>();
  for (const lvl of levelRows) {
    const prev = sellableByVariant.get(lvl.variantId) ?? 0;
    sellableByVariant.set(
      lvl.variantId,
      prev + computeSellableStock(lvl.onHand, lvl.reserved, lvl.safetyStock),
    );
  }

  const calcInputs = rawComponents.map((row) => ({
    row,
    componentVariantId: row.componentVariantId,
    quantity: row.quantity,
    sellableStock: sellableByVariant.get(row.componentVariantId) ?? 0,
  }));

  const { sellable, bottleneck: bottleneckInput } =
    computeBundleSellableStock(calcInputs);

  const components: BundleComponentSummary[] = calcInputs.map((item) => {
    const safeStock = Math.max(0, Math.floor(item.sellableStock));
    return {
      componentVariantId: item.row.componentVariantId,
      productId: item.row.productId,
      productName: item.row.productName,
      variantName: item.row.variantName,
      sku: item.row.sku,
      ean: item.row.ean,
      imageUrl: item.row.imageUrl ?? item.row.productImageUrl,
      quantity: item.row.quantity,
      sellableStock: item.sellableStock,
      availableSets: Math.floor(safeStock / item.row.quantity),
      weightGrams: item.row.weightGrams,
      purchasePriceGross: item.row.purchasePriceGross,
      currency: item.row.currency,
      isBottleneck:
        bottleneckInput?.componentVariantId === item.row.componentVariantId,
    };
  });

  const bottleneck: BundleStockBottleneck | null = bottleneckInput
    ? {
        componentVariantId: bottleneckInput.row.componentVariantId,
        productId: bottleneckInput.row.productId,
        productName: bottleneckInput.row.productName,
        variantName: bottleneckInput.row.variantName,
        sku: bottleneckInput.row.sku,
        requiredQuantity: bottleneckInput.row.quantity,
        sellableStock: bottleneckInput.sellableStock,
        availableSets: sellable,
      }
    : null;

  return { sellable, bottleneck, components };
}

export async function enqueueParentBundleSyncsInTx(
  tx: DbExecutor,
  accountId: string,
  componentVariantId: string,
): Promise<number> {
  const parents = await tx
    .select({ bundleVariantId: productBundleComponents.bundleVariantId })
    .from(productBundleComponents)
    .where(
      and(
        eq(productBundleComponents.accountId, accountId),
        eq(productBundleComponents.componentVariantId, componentVariantId),
      ),
    );

  if (parents.length === 0) {
    return 0;
  }

  const uniqueParentIds = [
    ...new Set(parents.map((p) => p.bundleVariantId)),
  ].sort();

  for (const bundleVariantId of uniqueParentIds) {
    await incrementVariantRevisionAndEnqueueSyncInTx(
      tx,
      accountId,
      bundleVariantId,
      { propagateToBundles: false },
    );
  }

  return uniqueParentIds.length;
}

export interface ExpandedOrderReservationTarget {
  readonly item: InventoryOrderLineInput;
  readonly variantId: string;
  readonly targetQuantity: number;
  readonly reasonSuffix?: string;
}

function aggregateBundlePurchaseCost(
  components: readonly RawBundleComponentRow[],
): { readonly gross: string; readonly currency: string } | null {
  if (components.length === 0) {
    return null;
  }
  let totalCents = 0;
  let sharedCurrency: string | null = null;
  for (const component of components) {
    if (component.purchasePriceGross === null) {
      return null;
    }
    const parsed = Number(component.purchasePriceGross);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return null;
    }
    const currency = component.currency.toUpperCase();
    if (sharedCurrency === null) {
      sharedCurrency = currency;
    } else if (sharedCurrency !== currency) {
      return null;
    }
    totalCents += Math.round(parsed * 100) * component.quantity;
  }
  if (!sharedCurrency) {
    return null;
  }
  return {
    gross: (totalCents / 100).toFixed(2),
    currency: sharedCurrency,
  };
}

export async function expandMatchedOrderItemsForBundlesInTx(
  tx: DbExecutor,
  params: {
    accountId: string;
    orderId: string;
    matchedItems: readonly {
      readonly item: InventoryOrderLineInput;
      readonly variantId: string;
    }[];
  },
): Promise<{
  readonly targets: ExpandedOrderReservationTarget[];
  readonly warnings: OrderInventoryWarning[];
}> {
  const { accountId, orderId, matchedItems } = params;
  const warnings: OrderInventoryWarning[] = [];
  if (matchedItems.length === 0) {
    return { targets: [], warnings };
  }

  const uniqueVariantIds = [
    ...new Set(matchedItems.map((m) => m.variantId)),
  ].sort();
  const variantRows = await tx
    .select({
      id: productVariants.id,
      kind: productVariants.kind,
      sku: productVariants.sku,
      name: productVariants.name,
    })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.accountId, accountId),
        inArray(productVariants.id, uniqueVariantIds),
      ),
    );

  const variantById = new Map<
    string,
    { id: string; kind: string; sku: string; name: string }
  >();
  for (const v of variantRows) {
    variantById.set(v.id, v);
  }

  const bundleMatchedIds = uniqueVariantIds.filter(
    (id) => variantById.get(id)?.kind === "BUNDLE",
  );
  if (bundleMatchedIds.length === 0) {
    return {
      targets: matchedItems.map((m) => ({
        item: m.item,
        variantId: m.variantId,
        targetQuantity: m.item.quantity,
      })),
      warnings,
    };
  }

  const bundleOrderItemIds = matchedItems
    .filter((m) => variantById.get(m.variantId)?.kind === "BUNDLE")
    .map((m) => m.item.orderItemId);

  const orderItemRows =
    bundleOrderItemIds.length > 0
      ? await tx
          .select({
            id: orderItems.id,
            metadata: orderItems.metadata,
            unitPurchasePriceGross: orderItems.unitPurchasePriceGross,
          })
          .from(orderItems)
          .where(
            and(
              eq(orderItems.orderId, orderId),
              inArray(orderItems.id, bundleOrderItemIds),
            ),
          )
      : [];

  const orderItemById = new Map<
    string,
    {
      id: string;
      metadata: Record<string, unknown>;
      unitPurchasePriceGross: string | null;
    }
  >();
  for (const row of orderItemRows) {
    orderItemById.set(row.id, row);
  }

  const componentsMap = await getBundleComponentsMapInTx(
    tx,
    accountId,
    bundleMatchedIds,
  );

  const targets: ExpandedOrderReservationTarget[] = [];

  for (const match of matchedItems) {
    const variant = variantById.get(match.variantId);
    if (!variant || variant.kind !== "BUNDLE") {
      targets.push({
        item: match.item,
        variantId: match.variantId,
        targetQuantity: match.item.quantity,
      });
      continue;
    }

    const orderItemRow = orderItemById.get(match.item.orderItemId);
    const existingSnapshot = parseOrderItemBundleSnapshot(
      orderItemRow?.metadata,
    );

    if (existingSnapshot) {
      for (const comp of existingSnapshot.components) {
        targets.push({
          item: match.item,
          variantId: comp.variantId,
          targetQuantity: Math.max(
            0,
            match.item.quantity * comp.quantityPerSet,
          ),
          reasonSuffix: `set ${existingSnapshot.bundleSku}`,
        });
      }
      continue;
    }

    const rawComponents = componentsMap.get(match.variantId) ?? [];
    if (rawComponents.length === 0) {
      warnings.push({
        type: "INVALID_OFFER_LINK",
        orderItemId: match.item.orderItemId,
        sku: match.item.sku,
        ean: match.item.ean,
        externalOfferId: match.item.externalOfferId,
        variantId: match.variantId,
        requestedQuantity: match.item.quantity,
        message: `Set '${variant.sku}' has no active components configured; reservation skipped.`,
      });
      continue;
    }

    const snapshot: OrderItemBundleSnapshot = {
      bundleVariantId: variant.id,
      bundleSku: variant.sku,
      bundleName: variant.name,
      components: rawComponents.map((c) => ({
        variantId: c.componentVariantId,
        productId: c.productId,
        sku: c.sku,
        ean: c.ean,
        name: c.variantName,
        productName: c.productName,
        imageUrl: c.imageUrl ?? c.productImageUrl,
        quantityPerSet: c.quantity,
        totalQuantity: Math.max(1, match.item.quantity * c.quantity),
      })),
    };

    const existingMeta =
      orderItemRow &&
      orderItemRow.metadata &&
      typeof orderItemRow.metadata === "object" &&
      !Array.isArray(orderItemRow.metadata)
        ? orderItemRow.metadata
        : {};
    const aggregatedCost =
      orderItemRow?.unitPurchasePriceGross === null ||
      orderItemRow?.unitPurchasePriceGross === undefined
        ? aggregateBundlePurchaseCost(rawComponents)
        : null;

    await tx
      .update(orderItems)
      .set({
        metadata: {
          ...existingMeta,
          bundleSnapshot: snapshot,
        },
        ...(aggregatedCost
          ? {
              unitPurchasePriceGross: aggregatedCost.gross,
              unitPurchasePriceCurrency: aggregatedCost.currency,
            }
          : {}),
      })
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.id, match.item.orderItemId),
        ),
      );

    for (const comp of snapshot.components) {
      targets.push({
        item: match.item,
        variantId: comp.variantId,
        targetQuantity: Math.max(0, match.item.quantity * comp.quantityPerSet),
        reasonSuffix: `set ${snapshot.bundleSku}`,
      });
    }
  }

  return { targets, warnings };
}
