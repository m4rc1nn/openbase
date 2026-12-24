import { Type, type Static } from "@sinclair/typebox";

export enum AnalyticsPeriod {
  LAST_7_DAYS = "7d",
  LAST_30_DAYS = "30d",
  LAST_90_DAYS = "90d",
}

export const AnalyticsPeriodSchema = Type.Enum(AnalyticsPeriod);

export const AnalyticsOverviewQuerySchema = Type.Object(
  {
    period: Type.Optional(AnalyticsPeriodSchema),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
export type AnalyticsOverviewQuery = Static<
  typeof AnalyticsOverviewQuerySchema
>;

export const AnalyticsKpisSchema = Type.Object(
  {
    grossRevenue: Type.String(),
    netRevenue: Type.String(),
    ordersCount: Type.Integer({ minimum: 0 }),
    unitsSold: Type.Integer({ minimum: 0 }),
    averageOrderValue: Type.String(),
    previousGrossRevenue: Type.String(),
    grossRevenueDeltaPct: Type.Union([Type.Number(), Type.Null()]),
    previousOrdersCount: Type.Integer({ minimum: 0 }),
    ordersCountDeltaPct: Type.Union([Type.Number(), Type.Null()]),
    estimatedGrossProfit: Type.String(),
    estimatedMarginPct: Type.Union([Type.Number(), Type.Null()]),
    costCoveragePct: Type.Number(),
    storageCostValue: Type.String(),
    storageRetailValue: Type.String(),
    plannedIncomingCostValue: Type.String(),
    plannedDeliveriesCount: Type.Integer({ minimum: 0 }),
    belowMinStockCount: Type.Integer({ minimum: 0 }),
    outOfStockCount: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type AnalyticsKpis = Static<typeof AnalyticsKpisSchema>;

export const AnalyticsDailyPointSchema = Type.Object(
  {
    date: Type.String(),
    ordersCount: Type.Integer({ minimum: 0 }),
    grossRevenue: Type.String(),
    estimatedGrossProfit: Type.String(),
  },
  { additionalProperties: false },
);
export type AnalyticsDailyPoint = Static<typeof AnalyticsDailyPointSchema>;

export const AnalyticsChannelBreakdownSchema = Type.Object(
  {
    integrationId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    label: Type.String(),
    provider: Type.Union([Type.String(), Type.Null()]),
    ordersCount: Type.Integer({ minimum: 0 }),
    grossRevenue: Type.String(),
    sharePct: Type.Number(),
    estimatedGrossProfit: Type.String(),
    costCoveragePct: Type.Number(),
  },
  { additionalProperties: false },
);
export type AnalyticsChannelBreakdown = Static<
  typeof AnalyticsChannelBreakdownSchema
>;

export const AnalyticsTopVariantSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    unitsSold: Type.Integer({ minimum: 0 }),
    grossRevenue: Type.String(),
    estimatedGrossProfit: Type.String(),
    marginPct: Type.Union([Type.Number(), Type.Null()]),
    totalSellable: Type.Integer(),
    daysOfStockLeft: Type.Union([Type.Integer(), Type.Null()]),
    plannedIncomingQuantity: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type AnalyticsTopVariant = Static<typeof AnalyticsTopVariantSchema>;

export const AnalyticsRestockVariantSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    totalSellable: Type.Integer(),
    minStockAlert: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    isBelowMinStock: Type.Boolean(),
    sold30d: Type.Integer({ minimum: 0 }),
    daysOfStockLeft: Type.Union([Type.Integer(), Type.Null()]),
    plannedIncomingQuantity: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type AnalyticsRestockVariant = Static<
  typeof AnalyticsRestockVariantSchema
>;

export const AnalyticsSlowStockVariantSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    totalOnHand: Type.Integer(),
    sold30d: Type.Integer({ minimum: 0 }),
    stockCostValue: Type.Union([Type.String(), Type.Null()]),
    nearestExpiresAt: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type AnalyticsSlowStockVariant = Static<
  typeof AnalyticsSlowStockVariantSchema
>;

export const AnalyticsOverviewResponseSchema = Type.Object(
  {
    period: AnalyticsPeriodSchema,
    from: Type.String({ format: "date-time" }),
    to: Type.String({ format: "date-time" }),
    currency: Type.String(),
    excludedCurrenciesCount: Type.Integer({ minimum: 0 }),
    kpis: AnalyticsKpisSchema,
    dailySeries: Type.Array(AnalyticsDailyPointSchema),
    channels: Type.Array(AnalyticsChannelBreakdownSchema),
    topVariants: Type.Array(AnalyticsTopVariantSchema),
    restockSoon: Type.Array(AnalyticsRestockVariantSchema),
    slowStock: Type.Array(AnalyticsSlowStockVariantSchema),
  },
  { additionalProperties: false },
);
export type AnalyticsOverviewResponse = Static<
  typeof AnalyticsOverviewResponseSchema
>;
