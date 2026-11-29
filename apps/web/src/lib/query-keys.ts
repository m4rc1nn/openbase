import type {
  InventoryLevelsQuery,
  InventoryMovementsQuery,
  MarketplaceOffersQuery,
  OrderListQuery,
  ProductListQuery,
} from "@openbase/contracts";

export const queryKeys = {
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
    detail: (
      integrationId: string,
    ): readonly ["integrations", "detail", string] => [
      "integrations",
      "detail",
      integrationId,
    ],
    syncStatus: (
      integrationId: string,
      outboxEventId: string,
    ): readonly ["integrations", "sync", string, string] => [
      "integrations",
      "sync",
      integrationId,
      outboxEventId,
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
  },
  apiKeys: {
    all: (): readonly ["apiKeys"] => ["apiKeys"],
    list: (): readonly ["apiKeys", "list"] => ["apiKeys", "list"],
  },
  warehouses: {
    all: (): readonly ["warehouses"] => ["warehouses"],
    list: (): readonly ["warehouses", "list"] => ["warehouses", "list"],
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
      warehouseId?: string,
    ): readonly [
      "products",
      "bulkEditPreview",
      readonly string[],
      string | undefined,
    ] => ["products", "bulkEditPreview", productIds, warehouseId],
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
};
