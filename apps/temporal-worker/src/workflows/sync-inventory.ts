import {
  defineSignal,
  proxyActivities,
  setHandler,
} from "@temporalio/workflow";
import type * as activities from "../activities/index";
import type { InventoryStockItem } from "../activities/inventory";

export interface SyncInventoryInput {
  integrationId: string;
  listingId?: string;
  variantId?: string;
  requestedRevision?: number;
  items?: InventoryStockItem[];
  batchSize?: number;
}

export interface SyncInventoryResult {
  integrationId: string;
  totalItems: number;
  pushedCount: number;
  skippedCount: number;
  completedAt: string;
}

export const notifyRevisionSignal = defineSignal<[number]>("notifyRevision");

const { pushInventoryStockActivity, syncListingStockActivity } =
  proxyActivities<typeof activities>({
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
        "ListingNotFoundError",
      ],
    },
  });

export async function syncInventoryWorkflow(
  input: SyncInventoryInput,
): Promise<SyncInventoryResult> {
  if (input.listingId) {
    let highestSignaledRevision = input.requestedRevision ?? 0;

    setHandler(notifyRevisionSignal, (revision: number) => {
      if (revision > highestSignaledRevision) {
        highestSignaledRevision = revision;
      }
    });

    let pushedCount = 0;
    let skippedCount = 0;
    let iterations = 0;

    while (iterations < 50) {
      iterations += 1;
      const outcome = await syncListingStockActivity({
        integrationId: input.integrationId,
        listingId: input.listingId,
      });

      if (outcome.pushed) {
        pushedCount += 1;
      } else {
        skippedCount += 1;
      }

      if (
        outcome.currentRevision >= highestSignaledRevision &&
        outcome.lastSyncedVersion >= outcome.requestedVersion
      ) {
        break;
      }
    }

    return {
      integrationId: input.integrationId,
      totalItems: 1,
      pushedCount,
      skippedCount,
      completedAt: new Date().toISOString(),
    };
  }

  const items = input.items ?? [];
  const batchSize = input.batchSize ?? 50;
  let pushedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const result = await pushInventoryStockActivity({
      integrationId: input.integrationId,
      items: batch,
    });

    pushedCount += result.pushedCount;
    skippedCount += result.skippedCount;
  }

  return {
    integrationId: input.integrationId,
    totalItems: items.length,
    pushedCount,
    skippedCount,
    completedAt: new Date().toISOString(),
  };
}
