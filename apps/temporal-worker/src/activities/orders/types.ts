import type { CreateOrderRequest, OrderStatus } from "@openbase/contracts";
import type { DbClient } from "@openbase/database";

export interface MarketplaceConflictWarning {
  readonly type: "MARKETPLACE_CANCELLATION_CONFLICT";
  readonly existingStatus: string;
  readonly incomingStatus: OrderStatus;
  readonly detectedAt: string;
}

export interface InboundStatusResolution {
  readonly status: OrderStatus;
  readonly changed: boolean;
  readonly conflict?: MarketplaceConflictWarning;
}

export interface FetchMarketplaceOrdersActivityInput {
  integrationId: string;
  sinceIso?: string;
  cursor?: string;
}

export interface FetchMarketplaceOrdersActivityOutput {
  orders: CreateOrderRequest[];
  nextCursor?: string;
}

export interface PersistOrdersActivityInput {
  integrationId: string;
  orders: CreateOrderRequest[];
}

export interface PersistOrdersActivityOutput {
  persistedCount: number;
  insertedIds: string[];
}

export interface MarkIntegrationSyncedActivityInput {
  integrationId: string;
  syncedAtIso?: string;
}

export interface EnsureOrderSyncScheduleActivityInput {
  integrationId: string;
}

export interface StartOrderSyncRunActivityInput {
  integrationId: string;
  syncRunId?: string;
  workflowId: string;
}

export interface StartOrderSyncRunActivityOutput {
  syncRunId?: string;
  skipped: boolean;
}

export interface RecordOrderSyncPageProgressActivityInput {
  syncRunId: string;
  integrationId: string;
  fetchedDelta: number;
  persistedDelta: number;
  lastProcessedCursor: string | null;
}

export interface CompleteOrderSyncRunActivityInput {
  syncRunId: string;
}

export interface FailOrderSyncRunActivityInput {
  syncRunId: string;
  errorCode: string;
  errorMessage: string;
}

export interface SyncOrdersPageActivityInput {
  integrationId: string;
  syncRunId?: string;
  sinceIso?: string;
  cursor?: string;
  pageIndex: number;
}

export interface SyncOrdersPageActivityOutput {
  fetchedCount: number;
  persistedCount: number;
  nextCursor?: string;
  hasMore: boolean;
  resolvedSinceIso: string;
  alreadyRecorded: boolean;
  metrics: {
    allegroApiMs: number;
    dbPersistMs: number;
    pageTotalMs: number;
  };
}

export type DbTransaction = Parameters<
  Parameters<DbClient["transaction"]>[0]
>[0];
