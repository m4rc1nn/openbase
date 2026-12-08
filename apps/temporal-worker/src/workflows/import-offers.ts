import {
  ContinueAsNew,
  continueAsNew,
  proxyActivities,
} from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface ImportOffersInput {
  integrationId: string;
  importRunId: string;
}

const MAX_PAGES_PER_EXECUTION = 10;

const {
  importOffersPageActivity,
  reconcileImportRunStockActivity,
  failImportRunActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  heartbeatTimeout: "30 seconds",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "SchemaValidationError",
      "ImportRunNotFoundError",
      "IntegrationNotFoundError",
      "InactiveIntegrationError",
      "UnsupportedOfferImportError",
      "ContextUnavailableError",
    ],
  },
});

export async function importOffersWorkflow(
  input: ImportOffersInput,
): Promise<void> {
  try {
    let pagesProcessed = 0;
    let hasMore = true;

    while (hasMore && pagesProcessed < MAX_PAGES_PER_EXECUTION) {
      const result = await importOffersPageActivity({
        integrationId: input.integrationId,
        importRunId: input.importRunId,
      });
      hasMore = result.hasMore;
      pagesProcessed += 1;
    }

    if (hasMore) {
      await continueAsNew<typeof importOffersWorkflow>({
        integrationId: input.integrationId,
        importRunId: input.importRunId,
      });
      return;
    }

    await reconcileImportRunStockActivity({
      integrationId: input.integrationId,
      importRunId: input.importRunId,
    });
  } catch (err) {
    if (err instanceof ContinueAsNew) {
      throw err;
    }
    await failImportRunActivity({
      importRunId: input.importRunId,
      errorSummary: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
