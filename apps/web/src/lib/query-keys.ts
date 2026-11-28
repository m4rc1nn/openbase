import type { OrderListQuery } from "@openbase/contracts";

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
};
