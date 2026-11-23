import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";
import type { InventoryStockItem } from "../activities/inventory.js";

export interface SyncInventoryInput {
  integrationId: string;
  items: InventoryStockItem[];
  batchSize?: number;
}

export interface SyncInventoryResult {
  integrationId: string;
  totalItems: number;
  pushedCount: number;
  skippedCount: number;
  completedAt: string;
}

const { pushInventoryStockActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  heartbeatTimeout: "30 seconds",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "IntegrationNotFoundError",
      "InactiveIntegrationError",
      "UnsupportedMarketplaceError",
    ],
  },
});

export async function syncInventoryWorkflow(
  input: SyncInventoryInput,
): Promise<SyncInventoryResult> {
  const batchSize = input.batchSize ?? 50;
  let pushedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < input.items.length; i += batchSize) {
    const batch = input.items.slice(i, i + batchSize);
    const result = await pushInventoryStockActivity({
      integrationId: input.integrationId,
      items: batch,
    });

    pushedCount += result.pushedCount;
    skippedCount += result.skippedCount;
  }

  return {
    integrationId: input.integrationId,
    totalItems: input.items.length,
    pushedCount,
    skippedCount,
    completedAt: new Date().toISOString(),
  };
}
