import { continueAsNew, proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface SyncMarketplaceOffersInput {
  integrationId: string;
  offset?: number;
}

const MAX_PAGES_PER_EXECUTION = 10;

const { syncMarketplaceOffersPageActivity } = proxyActivities<
  typeof activities
>({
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
      "UnsupportedOfferImportError",
      "ContextUnavailableError",
    ],
  },
});

export async function syncMarketplaceOffersWorkflow(
  input: SyncMarketplaceOffersInput,
): Promise<void> {
  let offset = input.offset ?? 0;
  let pagesProcessed = 0;
  let hasMore = true;

  while (hasMore && pagesProcessed < MAX_PAGES_PER_EXECUTION) {
    const result = await syncMarketplaceOffersPageActivity({
      integrationId: input.integrationId,
      offset,
    });
    hasMore = result.hasMore;
    offset = result.nextOffset;
    pagesProcessed += 1;
  }

  if (hasMore) {
    await continueAsNew<typeof syncMarketplaceOffersWorkflow>({
      integrationId: input.integrationId,
      offset,
    });
  }
}
