import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface SyncOrdersInput {
  integrationId: string;
  sinceIso?: string;
}

export interface SyncOrdersResult {
  integrationId: string;
  totalFetched: number;
  totalPages: number;
  persistedCount: number;
  completedAt: string;
}

const {
  fetchMarketplaceOrdersActivity,
  persistOrdersActivity,
  markIntegrationSyncedActivity,
  ensureOrderSyncScheduleActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "NotFoundError",
      "InactiveIntegrationError",
      "UnsupportedProviderError",
    ],
  },
});

export async function syncOrdersWorkflow(
  input: SyncOrdersInput,
): Promise<SyncOrdersResult> {
  await ensureOrderSyncScheduleActivity({
    integrationId: input.integrationId,
  });

  let cursor: string | undefined = undefined;
  let totalFetched = 0;
  let totalPages = 0;
  let persistedCount = 0;

  do {
    const page: activities.FetchMarketplaceOrdersActivityOutput =
      await fetchMarketplaceOrdersActivity({
        integrationId: input.integrationId,
        sinceIso: input.sinceIso,
        cursor,
      });

    totalPages += 1;
    totalFetched += page.orders.length;

    if (page.orders.length > 0) {
      const persisted = await persistOrdersActivity({
        integrationId: input.integrationId,
        orders: page.orders,
      });
      persistedCount += persisted.persistedCount;
    }

    cursor = page.nextCursor;
  } while (cursor);

  const completedAt = new Date().toISOString();
  await markIntegrationSyncedActivity({
    integrationId: input.integrationId,
    syncedAtIso: completedAt,
  });

  return {
    integrationId: input.integrationId,
    totalFetched,
    totalPages,
    persistedCount,
    completedAt,
  };
}
