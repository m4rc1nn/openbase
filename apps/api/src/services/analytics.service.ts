import {
  AnalyticsPeriod,
  computeSellableStock,
  DeliveryStatus,
  parseOrderItemBundleSnapshot,
  ProductStatus,
  ProductVariantKind,
  type AnalyticsChannelBreakdown,
  type AnalyticsDailyPoint,
  type AnalyticsOverviewQuery,
  type AnalyticsOverviewResponse,
  type AnalyticsRestockVariant,
  type AnalyticsSlowStockVariant,
  type AnalyticsTopVariant,
} from "@openbase/contracts";
import {
  and,
  deliveries,
  deliveryItems,
  eq,
  inArray,
  integrations,
  inventoryLevels,
  inventoryLots,
  inventoryReservations,
  isNotNull,
  isNull,
  notInArray,
  orderItems,
  orders,
  products,
  productVariants,
  sql,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  resolveOrderItemCosts,
  type ReservationVariantCostLink,
} from "./orders/cost-resolution";

export interface AnalyticsService {
  getOverview(
    auth: AuthContext,
    query: AnalyticsOverviewQuery,
  ): Promise<AnalyticsOverviewResponse>;
}

const EXCLUDED_ORDER_STATUSES = ["CANCELLED", "RETURNED"] as const;
const MS_PER_DAY = 86_400_000;

function periodToDays(period: AnalyticsPeriod): number {
  switch (period) {
    case AnalyticsPeriod.LAST_7_DAYS:
      return 7;
    case AnalyticsPeriod.LAST_90_DAYS:
      return 90;
    case AnalyticsPeriod.LAST_30_DAYS:
    default:
      return 30;
  }
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseRequiredMoney(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `Invalid numeric money value in database: '${String(value)}'`,
    );
  }
  return parsed;
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? null : 0;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function computeDaysOfStockLeft(
  sellable: number,
  sold30d: number,
): number | null {
  if (sold30d <= 0) return null;
  if (sellable <= 0) return 0;
  const dailyRate = sold30d / 30;
  return Math.max(0, Math.floor(sellable / dailyRate));
}

export function createDrizzleAnalyticsService(db: DbClient): AnalyticsService {
  return {
    async getOverview(auth, query) {
      const period = query.period ?? AnalyticsPeriod.LAST_30_DAYS;
      const days = periodToDays(period);

      const now = new Date();
      const endOfToday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      );
      const fromDate = new Date(endOfToday.getTime() - days * MS_PER_DAY);
      const prevFromDate = new Date(fromDate.getTime() - days * MS_PER_DAY);
      const thirtyDaysAgo = new Date(endOfToday.getTime() - 30 * MS_PER_DAY);

      const effectiveOrderDate = sql<Date>`COALESCE(${orders.externalCreatedAt}, ${orders.createdAt})`;
      const baseOrderWhere = [
        eq(orders.accountId, auth.accountId),
        isNull(orders.deletedAt),
        notInArray(orders.status, [...EXCLUDED_ORDER_STATUSES]),
        ...(query.integrationId
          ? [eq(orders.integrationId, query.integrationId)]
          : []),
      ];

      const [
        currentOrders,
        previousOrders,
        integrationRows,
        standardVariants,
        inventoryLevelRows,
        plannedItemRows,
        plannedDeliveryCountRows,
        sold30dRows,
        nearestExpiryRows,
      ] = await Promise.all([
        db
          .select({
            id: orders.id,
            integrationId: orders.integrationId,
            totalGross: orders.totalGross,
            currency: orders.currency,
            effectiveAt: effectiveOrderDate,
          })
          .from(orders)
          .where(
            and(
              ...baseOrderWhere,
              sql`${effectiveOrderDate} >= ${fromDate.toISOString()}::timestamptz`,
              sql`${effectiveOrderDate} < ${endOfToday.toISOString()}::timestamptz`,
            ),
          ),
        db
          .select({
            id: orders.id,
            totalGross: orders.totalGross,
            currency: orders.currency,
          })
          .from(orders)
          .where(
            and(
              ...baseOrderWhere,
              sql`${effectiveOrderDate} >= ${prevFromDate.toISOString()}::timestamptz`,
              sql`${effectiveOrderDate} < ${fromDate.toISOString()}::timestamptz`,
            ),
          ),
        db
          .select({
            id: integrations.id,
            name: integrations.name,
            provider: integrations.provider,
          })
          .from(integrations)
          .where(eq(integrations.accountId, auth.accountId)),
        db
          .select({
            id: productVariants.id,
            productId: productVariants.productId,
            productName: products.name,
            productStatus: products.status,
            productImageUrl: products.imageUrl,
            name: productVariants.name,
            sku: productVariants.sku,
            imageUrl: productVariants.imageUrl,
            priceGross: productVariants.priceGross,
            purchasePriceGross: productVariants.purchasePriceGross,
            currency: productVariants.currency,
          })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.accountId, productVariants.accountId),
              isNull(products.deletedAt),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              eq(productVariants.kind, ProductVariantKind.STANDARD),
              isNull(productVariants.deletedAt),
            ),
          ),
        db
          .select({
            variantId: inventoryLevels.variantId,
            onHand: inventoryLevels.onHand,
            reserved: inventoryLevels.reserved,
            safetyStock: inventoryLevels.safetyStock,
            minStockAlert: inventoryLevels.minStockAlert,
          })
          .from(inventoryLevels)
          .where(eq(inventoryLevels.accountId, auth.accountId)),
        db
          .select({
            variantId: deliveryItems.variantId,
            quantity: deliveryItems.quantity,
            unitCostGross: deliveryItems.unitPurchasePriceGross,
            currency: deliveryItems.currency,
          })
          .from(deliveryItems)
          .innerJoin(
            deliveries,
            and(
              eq(deliveries.id, deliveryItems.deliveryId),
              eq(deliveries.accountId, deliveryItems.accountId),
              eq(deliveries.status, DeliveryStatus.DRAFT),
              isNull(deliveries.deletedAt),
            ),
          )
          .where(eq(deliveryItems.accountId, auth.accountId)),
        db
          .select({
            count: sql<number>`count(*)::int`,
          })
          .from(deliveries)
          .where(
            and(
              eq(deliveries.accountId, auth.accountId),
              eq(deliveries.status, DeliveryStatus.DRAFT),
              isNull(deliveries.deletedAt),
            ),
          ),
        db
          .select({
            variantId: inventoryReservations.variantId,
            sold: sql<number>`COALESCE(SUM(${inventoryReservations.quantity}), 0)::int`,
          })
          .from(inventoryReservations)
          .innerJoin(
            orders,
            and(
              eq(orders.id, inventoryReservations.orderId),
              eq(orders.accountId, inventoryReservations.accountId),
              isNull(orders.deletedAt),
              notInArray(orders.status, [...EXCLUDED_ORDER_STATUSES]),
            ),
          )
          .where(
            and(
              eq(inventoryReservations.accountId, auth.accountId),
              inArray(inventoryReservations.status, ["ACTIVE", "FULFILLED"]),
              sql`${effectiveOrderDate} >= ${thirtyDaysAgo.toISOString()}::timestamptz`,
            ),
          )
          .groupBy(inventoryReservations.variantId),
        db
          .select({
            variantId: inventoryLots.variantId,
            nearestExpiresAt: sql<string>`MIN(${inventoryLots.expiresAt})::text`,
          })
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.accountId, auth.accountId),
              isNotNull(inventoryLots.expiresAt),
              sql`${inventoryLots.remainingQuantity} > 0`,
            ),
          )
          .groupBy(inventoryLots.variantId),
      ]);

      // Determine dominant currency (default PLN) so multi-currency amounts are never summed together.
      const orderCurrencyCounts = new Map<string, number>();
      for (const ord of currentOrders) {
        orderCurrencyCounts.set(
          ord.currency,
          (orderCurrencyCounts.get(ord.currency) ?? 0) + 1,
        );
      }
      const levelByVariantId = new Map(
        inventoryLevelRows.map((l) => [l.variantId, l]),
      );
      const variantById = new Map(standardVariants.map((v) => [v.id, v]));

      let dominantCurrency = "PLN";
      let excludedCurrenciesCount = 0;

      if (currentOrders.length > 0) {
        let maxCount = 0;
        for (const [curr, cnt] of orderCurrencyCounts.entries()) {
          if (cnt > maxCount) {
            dominantCurrency = curr;
            maxCount = cnt;
          }
        }
        excludedCurrenciesCount = currentOrders.filter(
          (o) => o.currency !== dominantCurrency,
        ).length;
      } else {
        const inventoryCurrencyCounts = new Map<string, number>();
        for (const variant of standardVariants) {
          const onHand = levelByVariantId.get(variant.id)?.onHand ?? 0;
          if (onHand > 0) {
            inventoryCurrencyCounts.set(
              variant.currency,
              (inventoryCurrencyCounts.get(variant.currency) ?? 0) + 1,
            );
          }
        }
        if (inventoryCurrencyCounts.size === 0) {
          for (const item of plannedItemRows) {
            const variant = variantById.get(item.variantId);
            const curr =
              item.unitCostGross !== null
                ? item.currency
                : variant?.purchasePriceGross !== null &&
                    variant?.purchasePriceGross !== undefined
                  ? variant.currency
                  : null;
            if (curr) {
              inventoryCurrencyCounts.set(
                curr,
                (inventoryCurrencyCounts.get(curr) ?? 0) + 1,
              );
            }
          }
        }
        let maxCount = 0;
        for (const [curr, cnt] of inventoryCurrencyCounts.entries()) {
          if (cnt > maxCount) {
            dominantCurrency = curr;
            maxCount = cnt;
          }
        }
        for (const [curr, cnt] of inventoryCurrencyCounts.entries()) {
          if (curr !== dominantCurrency) {
            excludedCurrenciesCount += cnt;
          }
        }
      }

      const dominantCurrentOrders = currentOrders.filter(
        (o) => o.currency === dominantCurrency,
      );
      const dominantPreviousOrders = previousOrders.filter(
        (o) => o.currency === dominantCurrency,
      );

      const orderById = new Map(dominantCurrentOrders.map((o) => [o.id, o]));
      const currentOrderIds = dominantCurrentOrders.map((o) => o.id);

      const lineItems =
        currentOrderIds.length > 0
          ? await db
              .select({
                id: orderItems.id,
                orderId: orderItems.orderId,
                sku: orderItems.sku,
                quantity: orderItems.quantity,
                unitPriceGross: orderItems.unitPriceGross,
                unitPurchasePriceGross: orderItems.unitPurchasePriceGross,
                unitPurchasePriceCurrency: orderItems.unitPurchasePriceCurrency,
                vatRate: orderItems.vatRate,
                metadata: orderItems.metadata,
              })
              .from(orderItems)
              .where(inArray(orderItems.orderId, currentOrderIds))
          : [];

      const integrationById = new Map(integrationRows.map((i) => [i.id, i]));
      const variantBySku = new Map(standardVariants.map((v) => [v.sku, v]));
      const sold30dByVariantId = new Map(
        sold30dRows.map((r) => [r.variantId, r.sold]),
      );
      const nearestExpiryByVariantId = new Map(
        nearestExpiryRows.map((r) => [r.variantId, r.nearestExpiresAt]),
      );

      const missingSnapshotOrderIds = Array.from(
        new Set(
          lineItems
            .filter((line) => line.unitPurchasePriceGross === null)
            .map((line) => line.orderId),
        ),
      );
      const reservationByOrderItemId = new Map<
        string,
        ReservationVariantCostLink & { readonly priority: number }
      >();
      if (missingSnapshotOrderIds.length > 0) {
        const reservationRows = await db
          .select({
            orderItemId: inventoryReservations.orderItemId,
            variantId: productVariants.id,
            productId: productVariants.productId,
            kind: productVariants.kind,
            purchasePriceGross: productVariants.purchasePriceGross,
            currency: productVariants.currency,
            status: inventoryReservations.status,
            updatedAt: inventoryReservations.updatedAt,
          })
          .from(inventoryReservations)
          .innerJoin(
            productVariants,
            and(
              eq(productVariants.accountId, inventoryReservations.accountId),
              eq(productVariants.id, inventoryReservations.variantId),
              isNull(productVariants.deletedAt),
            ),
          )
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
              eq(inventoryReservations.accountId, auth.accountId),
              inArray(inventoryReservations.orderId, missingSnapshotOrderIds),
              inArray(inventoryReservations.status, ["ACTIVE", "FULFILLED"]),
            ),
          )
          .orderBy(sql`${inventoryReservations.updatedAt} DESC`);

        for (const link of reservationRows) {
          const priority = link.status === "ACTIVE" ? 2 : 1;
          const existing = reservationByOrderItemId.get(link.orderItemId);
          if (!existing || priority > existing.priority) {
            reservationByOrderItemId.set(link.orderItemId, {
              productId: link.productId,
              variantId: link.variantId,
              kind: link.kind,
              purchasePriceGross: link.purchasePriceGross,
              currency: link.currency,
              priority,
            });
          }
        }
      }

      const resolvedCosts =
        lineItems.length > 0
          ? await resolveOrderItemCosts(
              db,
              auth.accountId,
              lineItems.map((line) => ({
                id: line.id,
                sku: line.sku,
                orderCurrency: dominantCurrency,
                unitPurchasePriceGross: line.unitPurchasePriceGross ?? null,
                unitPurchasePriceCurrency:
                  line.unitPurchasePriceCurrency ?? null,
                bundleSnapshot: parseOrderItemBundleSnapshot(line.metadata),
                reservationVariant: reservationByOrderItemId.get(line.id),
              })),
            )
          : new Map();

      const plannedQtyByVariantId = new Map<string, number>();
      let plannedIncomingCostValue = 0;
      for (const item of plannedItemRows) {
        plannedQtyByVariantId.set(
          item.variantId,
          (plannedQtyByVariantId.get(item.variantId) ?? 0) + item.quantity,
        );
        const variant = variantById.get(item.variantId);
        const resolvedPlanned =
          item.unitCostGross !== null
            ? { cost: item.unitCostGross, currency: item.currency }
            : variant?.purchasePriceGross !== null &&
                variant?.purchasePriceGross !== undefined
              ? { cost: variant.purchasePriceGross, currency: variant.currency }
              : null;
        if (resolvedPlanned && resolvedPlanned.currency === dominantCurrency) {
          plannedIncomingCostValue +=
            parseRequiredMoney(resolvedPlanned.cost) * item.quantity;
        }
      }

      // Daily series scaffold covering every UTC calendar day in range.
      const dailyMap = new Map<
        string,
        {
          ordersCount: number;
          grossRevenue: number;
          estimatedGrossProfit: number;
        }
      >();
      for (let i = 0; i < days; i += 1) {
        const day = new Date(fromDate.getTime() + i * MS_PER_DAY);
        dailyMap.set(toIsoDate(day), {
          ordersCount: 0,
          grossRevenue: 0,
          estimatedGrossProfit: 0,
        });
      }

      const channelMap = new Map<
        string,
        {
          integrationId: string | null;
          label: string;
          provider: string | null;
          ordersCount: number;
          grossRevenue: number;
          estimatedGrossProfit: number;
          coveredRevenue: number;
          itemRevenue: number;
        }
      >();

      let grossRevenue = 0;
      for (const ord of dominantCurrentOrders) {
        const orderTotal = parseRequiredMoney(ord.totalGross);
        grossRevenue += orderTotal;
        const dateKey = toIsoDate(new Date(ord.effectiveAt));
        const dayBucket = dailyMap.get(dateKey);
        if (dayBucket) {
          dayBucket.ordersCount += 1;
          dayBucket.grossRevenue += orderTotal;
        }

        const integration = integrationById.get(ord.integrationId);
        const channelKey = ord.integrationId;
        const channelBucket = channelMap.get(channelKey) ?? {
          integrationId: ord.integrationId,
          label: integration?.name ?? "Unknown channel",
          provider: integration?.provider ?? null,
          ordersCount: 0,
          grossRevenue: 0,
          estimatedGrossProfit: 0,
          coveredRevenue: 0,
          itemRevenue: 0,
        };
        channelBucket.ordersCount += 1;
        channelBucket.grossRevenue += orderTotal;
        channelMap.set(channelKey, channelBucket);
      }

      const previousGrossRevenue = dominantPreviousOrders.reduce(
        (sum, ord) => sum + parseRequiredMoney(ord.totalGross),
        0,
      );

      let netRevenue = 0;
      let unitsSold = 0;
      let totalItemRevenue = 0;
      let coveredItemRevenue = 0;
      let estimatedGrossProfit = 0;

      const topVariantAgg = new Map<
        string,
        {
          variantId: string;
          productId: string;
          productName: string;
          variantName: string;
          sku: string;
          imageUrl: string | null;
          unitsSold: number;
          grossRevenue: number;
          estimatedGrossProfit: number;
          coveredRevenue: number;
        }
      >();

      for (const line of lineItems) {
        const ord = orderById.get(line.orderId);
        if (!ord) continue;
        const lineGross =
          parseRequiredMoney(line.unitPriceGross) * line.quantity;
        const vatRate = parseRequiredMoney(line.vatRate);
        const lineNet =
          vatRate > 0 ? lineGross / (1 + vatRate / 100) : lineGross;
        netRevenue += lineNet;
        unitsSold += line.quantity;
        totalItemRevenue += lineGross;

        const reservationVariant = reservationByOrderItemId.get(line.id);
        const variant =
          (reservationVariant
            ? variantById.get(reservationVariant.variantId)
            : undefined) ?? variantBySku.get(line.sku);
        const resolvedCost = resolvedCosts.get(line.id);
        const costCurrency =
          resolvedCost?.unitPurchasePriceCurrency ?? dominantCurrency;
        const resolvedUnitCost =
          resolvedCost?.unitPurchasePriceGross !== null &&
          resolvedCost?.unitPurchasePriceGross !== undefined &&
          costCurrency === dominantCurrency
            ? parseRequiredMoney(resolvedCost.unitPurchasePriceGross)
            : null;

        let lineProfit = 0;
        const channelBucket = channelMap.get(ord.integrationId);
        if (channelBucket) {
          channelBucket.itemRevenue += lineGross;
        }
        if (resolvedUnitCost !== null) {
          lineProfit = lineGross - resolvedUnitCost * line.quantity;
          coveredItemRevenue += lineGross;
          estimatedGrossProfit += lineProfit;
          const dateKey = toIsoDate(new Date(ord.effectiveAt));
          const dayBucket = dailyMap.get(dateKey);
          if (dayBucket) {
            dayBucket.estimatedGrossProfit += lineProfit;
          }
          if (channelBucket) {
            channelBucket.coveredRevenue += lineGross;
            channelBucket.estimatedGrossProfit += lineProfit;
          }
        }

        if (variant) {
          const agg = topVariantAgg.get(variant.id) ?? {
            variantId: variant.id,
            productId: variant.productId,
            productName: variant.productName,
            variantName: variant.name,
            sku: variant.sku,
            imageUrl: variant.imageUrl ?? variant.productImageUrl ?? null,
            unitsSold: 0,
            grossRevenue: 0,
            estimatedGrossProfit: 0,
            coveredRevenue: 0,
          };
          agg.unitsSold += line.quantity;
          agg.grossRevenue += lineGross;
          if (resolvedUnitCost !== null) {
            agg.estimatedGrossProfit += lineProfit;
            agg.coveredRevenue += lineGross;
          }
          topVariantAgg.set(variant.id, agg);
        }
      }

      const costCoveragePct =
        totalItemRevenue > 0
          ? Number(((coveredItemRevenue / totalItemRevenue) * 100).toFixed(1))
          : 0;
      const estimatedMarginPct =
        coveredItemRevenue > 0
          ? Number(
              ((estimatedGrossProfit / coveredItemRevenue) * 100).toFixed(1),
            )
          : null;

      let storageCostValue = 0;
      let storageRetailValue = 0;
      let belowMinStockCount = 0;
      let outOfStockCount = 0;

      const restockCandidates: AnalyticsRestockVariant[] = [];
      const slowStockCandidates: {
        row: AnalyticsSlowStockVariant;
        costNum: number | null;
      }[] = [];

      for (const variant of standardVariants) {
        const level = levelByVariantId.get(variant.id);
        const onHand = level?.onHand ?? 0;
        const reserved = level?.reserved ?? 0;
        const safetyStock = level?.safetyStock ?? 0;
        const minStockAlert = level?.minStockAlert ?? null;
        const sellable = computeSellableStock(onHand, reserved, safetyStock);
        const sold30d = sold30dByVariantId.get(variant.id) ?? 0;
        const daysOfStockLeft = computeDaysOfStockLeft(sellable, sold30d);
        const plannedIncomingQuantity =
          plannedQtyByVariantId.get(variant.id) ?? 0;
        const isBelowMinStock =
          minStockAlert !== null && sellable < minStockAlert;

        if (variant.productStatus === ProductStatus.ACTIVE) {
          if (sellable <= 0) outOfStockCount += 1;
          if (isBelowMinStock) belowMinStockCount += 1;
        }

        if (onHand > 0 && variant.currency === dominantCurrency) {
          storageRetailValue += onHand * parseRequiredMoney(variant.priceGross);
          if (variant.purchasePriceGross !== null) {
            storageCostValue +=
              onHand * parseRequiredMoney(variant.purchasePriceGross);
          }
        }

        if (
          variant.productStatus === ProductStatus.ACTIVE &&
          (isBelowMinStock ||
            (daysOfStockLeft !== null && daysOfStockLeft <= 14))
        ) {
          restockCandidates.push({
            variantId: variant.id,
            productId: variant.productId,
            productName: variant.productName,
            variantName: variant.name,
            sku: variant.sku,
            imageUrl: variant.imageUrl ?? variant.productImageUrl ?? null,
            totalSellable: sellable,
            minStockAlert,
            isBelowMinStock,
            sold30d,
            daysOfStockLeft,
            plannedIncomingQuantity,
          });
        }

        if (onHand > 0 && sold30d === 0) {
          const costNum =
            variant.purchasePriceGross !== null &&
            variant.currency === dominantCurrency
              ? onHand * parseRequiredMoney(variant.purchasePriceGross)
              : null;
          slowStockCandidates.push({
            costNum,
            row: {
              variantId: variant.id,
              productId: variant.productId,
              productName: variant.productName,
              variantName: variant.name,
              sku: variant.sku,
              imageUrl: variant.imageUrl ?? variant.productImageUrl ?? null,
              totalOnHand: onHand,
              sold30d: 0,
              stockCostValue: costNum !== null ? costNum.toFixed(2) : null,
              nearestExpiresAt:
                nearestExpiryByVariantId.get(variant.id) ?? null,
            },
          });
        }
      }

      const topVariants: AnalyticsTopVariant[] = [...topVariantAgg.values()]
        .sort((a, b) => b.grossRevenue - a.grossRevenue)
        .slice(0, 15)
        .map((agg) => {
          const level = levelByVariantId.get(agg.variantId);
          const sellable = computeSellableStock(
            level?.onHand ?? 0,
            level?.reserved ?? 0,
            level?.safetyStock ?? 0,
          );
          const sold30d = sold30dByVariantId.get(agg.variantId) ?? 0;
          return {
            variantId: agg.variantId,
            productId: agg.productId,
            productName: agg.productName,
            variantName: agg.variantName,
            sku: agg.sku,
            imageUrl: agg.imageUrl,
            unitsSold: agg.unitsSold,
            grossRevenue: agg.grossRevenue.toFixed(2),
            estimatedGrossProfit: agg.estimatedGrossProfit.toFixed(2),
            marginPct:
              agg.coveredRevenue > 0
                ? Number(
                    (
                      (agg.estimatedGrossProfit / agg.coveredRevenue) *
                      100
                    ).toFixed(1),
                  )
                : null,
            totalSellable: sellable,
            daysOfStockLeft: computeDaysOfStockLeft(sellable, sold30d),
            plannedIncomingQuantity:
              plannedQtyByVariantId.get(agg.variantId) ?? 0,
          };
        });

      restockCandidates.sort((a, b) => {
        if (a.isBelowMinStock !== b.isBelowMinStock) {
          return a.isBelowMinStock ? -1 : 1;
        }
        const aDays = a.daysOfStockLeft ?? Number.POSITIVE_INFINITY;
        const bDays = b.daysOfStockLeft ?? Number.POSITIVE_INFINITY;
        if (aDays !== bDays) return aDays - bDays;
        return b.sold30d - a.sold30d;
      });

      slowStockCandidates.sort((a, b) => {
        const aExp = a.row.nearestExpiresAt;
        const bExp = b.row.nearestExpiresAt;
        if (aExp && bExp && aExp !== bExp) return aExp.localeCompare(bExp);
        if (aExp && !bExp) return -1;
        if (!aExp && bExp) return 1;
        if (a.costNum !== null && b.costNum === null) return -1;
        if (a.costNum === null && b.costNum !== null) return 1;
        if (
          a.costNum !== null &&
          b.costNum !== null &&
          a.costNum !== b.costNum
        ) {
          return b.costNum - a.costNum;
        }
        return b.row.totalOnHand - a.row.totalOnHand;
      });

      const dailySeries: AnalyticsDailyPoint[] = [...dailyMap.entries()].map(
        ([date, point]) => ({
          date,
          ordersCount: point.ordersCount,
          grossRevenue: point.grossRevenue.toFixed(2),
          estimatedGrossProfit: point.estimatedGrossProfit.toFixed(2),
        }),
      );

      const channels: AnalyticsChannelBreakdown[] = [...channelMap.values()]
        .sort((a, b) => b.grossRevenue - a.grossRevenue)
        .map((ch) => ({
          integrationId: ch.integrationId,
          label: ch.label,
          provider: ch.provider,
          ordersCount: ch.ordersCount,
          grossRevenue: ch.grossRevenue.toFixed(2),
          sharePct:
            grossRevenue > 0
              ? Number(((ch.grossRevenue / grossRevenue) * 100).toFixed(1))
              : 0,
          estimatedGrossProfit: ch.estimatedGrossProfit.toFixed(2),
          costCoveragePct:
            ch.itemRevenue > 0
              ? Number(((ch.coveredRevenue / ch.itemRevenue) * 100).toFixed(1))
              : 0,
        }));

      const ordersCount = dominantCurrentOrders.length;
      const previousOrdersCount = dominantPreviousOrders.length;

      return {
        period,
        from: fromDate.toISOString(),
        to: endOfToday.toISOString(),
        currency: dominantCurrency,
        excludedCurrenciesCount,
        kpis: {
          grossRevenue: grossRevenue.toFixed(2),
          netRevenue: netRevenue.toFixed(2),
          ordersCount,
          unitsSold,
          averageOrderValue:
            ordersCount > 0 ? (grossRevenue / ordersCount).toFixed(2) : "0.00",
          previousGrossRevenue: previousGrossRevenue.toFixed(2),
          grossRevenueDeltaPct: calcDeltaPct(
            grossRevenue,
            previousGrossRevenue,
          ),
          previousOrdersCount,
          ordersCountDeltaPct: calcDeltaPct(ordersCount, previousOrdersCount),
          estimatedGrossProfit: estimatedGrossProfit.toFixed(2),
          estimatedMarginPct,
          costCoveragePct,
          storageCostValue: storageCostValue.toFixed(2),
          storageRetailValue: storageRetailValue.toFixed(2),
          plannedIncomingCostValue: plannedIncomingCostValue.toFixed(2),
          plannedDeliveriesCount: plannedDeliveryCountRows[0]?.count ?? 0,
          belowMinStockCount,
          outOfStockCount,
        },
        dailySeries,
        channels,
        topVariants,
        restockSoon: restockCandidates.slice(0, 15),
        slowStock: slowStockCandidates.slice(0, 15).map((item) => item.row),
      };
    },
  };
}
