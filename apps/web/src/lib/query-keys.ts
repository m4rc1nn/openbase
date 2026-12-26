import type {
  AnalyticsOverviewQuery,
  DeliveriesQuery,
  DeliveryPrefillQuery,
  InventoryLevelsQuery,
  InventoryLotsQuery,
  InventoryMovementsQuery,
  InventoryReservationsQuery,
  MarketplaceOffersQuery,
  OrderListQuery,
  ProductListQuery,
  StorageVariantsQuery,
} from "@openbase/contracts";

export const queryKeys = {
  analytics: {
    all: (): readonly ["analytics"] => ["analytics"],
    overview: (
      filters: AnalyticsOverviewQuery = {},
    ): readonly ["analytics", "overview", AnalyticsOverviewQuery] => [
      "analytics",
      "overview",
      filters,
    ],
  },
  users: {
    all: (): readonly ["users"] => ["users"],
    list: (): readonly ["users", "list"] => ["users", "list"],
  },
  health: {
    all: (): readonly ["health"] => ["health"],
    live: (): readonly ["health", "live"] => ["health", "live"],
    ready: (): readonly ["health", "ready"] => ["health", "ready"],
  },
  orders: {
    all: (): readonly ["orders"] => ["orders"],
    list: (
      filters: OrderListQuery = {},
    ): readonly ["orders", "list", OrderListQuery] => [
      "orders",
      "list",
      filters,
    ],
    detail: (orderId: string): readonly ["orders", "detail", string] => [
      "orders",
      "detail",
      orderId,
    ],
  },
  integrations: {
    all: (): readonly ["integrations"] => ["integrations"],
    list: (): readonly ["integrations", "list"] => ["integrations", "list"],
    summaries: (): readonly ["integrations", "summaries"] => [
      "integrations",
      "summaries",
    ],
    detail: (
      integrationId: string,
    ): readonly ["integrations", "detail", string] => [
      "integrations",
      "detail",
      integrationId,
    ],
    syncRuns: (
      integrationId: string,
    ): readonly ["integrations", "syncRuns", string] => [
      "integrations",
      "syncRuns",
      integrationId,
    ],
    syncStatus: (
      integrationId: string,
      syncRunId: string,
    ): readonly ["integrations", "sync", string, string] => [
      "integrations",
      "sync",
      integrationId,
      syncRunId,
    ],
    providers: (): readonly ["integrations", "providers"] => [
      "integrations",
      "providers",
    ],
    oauthConfig: (
      provider: string,
    ): readonly ["integrations", "oauthConfig", string] => [
      "integrations",
      "oauthConfig",
      provider.trim().toUpperCase(),
    ],
  },
  shipments: {
    all: (): readonly ["shipments"] => ["shipments"],
    dispatch: (
      dispatchId: string,
    ): readonly ["shipments", "dispatch", string] => [
      "shipments",
      "dispatch",
      dispatchId,
    ],
    tracking: (orderId: string): readonly ["shipments", "tracking", string] => [
      "shipments",
      "tracking",
      orderId,
    ],
    wzaProposals: (
      orderId: string,
      courierIntegrationId?: string,
    ): readonly ["shipments", "wzaProposals", string, string] => [
      "shipments",
      "wzaProposals",
      orderId,
      courierIntegrationId ?? "default",
    ],
  },
  products: {
    all: (): readonly ["products"] => ["products"],
    list: (
      filters: ProductListQuery = {},
    ): readonly ["products", "list", ProductListQuery] => [
      "products",
      "list",
      filters,
    ],
    variants: (
      filters: StorageVariantsQuery = {},
    ): readonly ["products", "variants", StorageVariantsQuery] => [
      "products",
      "variants",
      filters,
    ],
    detail: (productId: string): readonly ["products", "detail", string] => [
      "products",
      "detail",
      productId,
    ],
    importRun: (
      integrationId: string,
      runId: string,
    ): readonly ["products", "importRun", string, string] => [
      "products",
      "importRun",
      integrationId,
      runId,
    ],
    bulkEditPreview: (
      productIds: readonly string[],
    ): readonly ["products", "bulkEditPreview", readonly string[]] => [
      "products",
      "bulkEditPreview",
      productIds,
    ],
  },
  inventory: {
    all: (): readonly ["inventory"] => ["inventory"],
    levels: (
      filters: InventoryLevelsQuery = {},
    ): readonly ["inventory", "levels", InventoryLevelsQuery] => [
      "inventory",
      "levels",
      filters,
    ],
    movements: (
      filters: InventoryMovementsQuery = {},
    ): readonly ["inventory", "movements", InventoryMovementsQuery] => [
      "inventory",
      "movements",
      filters,
    ],
    reservations: (
      filters: InventoryReservationsQuery = {},
    ): readonly ["inventory", "reservations", InventoryReservationsQuery] => [
      "inventory",
      "reservations",
      filters,
    ],
    lots: (
      filters: InventoryLotsQuery = {},
    ): readonly ["inventory", "lots", InventoryLotsQuery] => [
      "inventory",
      "lots",
      filters,
    ],
  },
  deliveries: {
    all: (): readonly ["deliveries"] => ["deliveries"],
    list: (
      filters: DeliveriesQuery = {},
    ): readonly ["deliveries", "list", DeliveriesQuery] => [
      "deliveries",
      "list",
      filters,
    ],
    suppliers: (): readonly ["deliveries", "suppliers"] => [
      "deliveries",
      "suppliers",
    ],
    prefill: (
      query: DeliveryPrefillQuery,
    ): readonly ["deliveries", "prefill", DeliveryPrefillQuery] => [
      "deliveries",
      "prefill",
      query,
    ],
    detail: (deliveryId: string): readonly ["deliveries", "detail", string] => [
      "deliveries",
      "detail",
      deliveryId,
    ],
  },
  marketplaceOffers: {
    all: (): readonly ["marketplaceOffers"] => ["marketplaceOffers"],
    list: (
      filters: MarketplaceOffersQuery = {},
    ): readonly ["marketplaceOffers", "list", MarketplaceOffersQuery] => [
      "marketplaceOffers",
      "list",
      filters,
    ],
    detail: (
      offerId: string,
    ): readonly ["marketplaceOffers", "detail", string] => [
      "marketplaceOffers",
      "detail",
      offerId,
    ],
    syncRuns: (
      integrationId: string,
    ): readonly ["marketplaceOffers", "syncRuns", string] => [
      "marketplaceOffers",
      "syncRuns",
      integrationId,
    ],
    syncRun: (
      integrationId: string,
      syncRunId: string,
    ): readonly ["marketplaceOffers", "syncRun", string, string] => [
      "marketplaceOffers",
      "syncRun",
      integrationId,
      syncRunId,
    ],
  },
  bulkEdit: {
    selection: (
      selectionId: string,
    ): readonly ["bulkEdit", "selection", string] => [
      "bulkEdit",
      "selection",
      selectionId,
    ],
    productsPreview: (
      key: string,
    ): readonly ["bulkEdit", "productsPreview", string] => [
      "bulkEdit",
      "productsPreview",
      key,
    ],
    setsPreview: (
      key: string,
    ): readonly ["bulkEdit", "setsPreview", string] => [
      "bulkEdit",
      "setsPreview",
      key,
    ],
    offersPreview: (
      key: string,
    ): readonly ["bulkEdit", "offersPreview", string] => [
      "bulkEdit",
      "offersPreview",
      key,
    ],
  },
};
