import {
  ContinueAsNew,
  continueAsNew,
  proxyActivities,
} from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface SyncMarketplaceOffersInput {
  integrationId: string;
  syncRunId?: string;
  offset?: number;
  cursor?: string;
  syncStartedAtIso?: string;
  ensureSchedule?: boolean;
}

const MAX_PAGES_PER_EXECUTION = 10;

const {
  ensureOfferSyncScheduleActivity,
  syncMarketplaceOffersPageActivity,
  archiveMissingMarketplaceOffersActivity,
  completeMarketplaceOfferSyncRunActivity,
  failMarketplaceOfferSyncRunActivity,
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
      "IntegrationNotFoundError",
      "InactiveIntegrationError",
      "UnsupportedOfferImportError",
      "ContextUnavailableError",
      "InvalidSyncTimestampError",
    ],
  },
});

function extractWorkflowErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) {
    return "Marketplace offer sync failed.";
  }
  const cause = err.cause;
  if (cause instanceof Error && cause.message) {
    const nested = cause.cause;
    if (nested instanceof Error && nested.message) {
      return `${cause.message}: ${nested.message}`;
    }
    return cause.message;
  }
  return err.message;
}

export async function syncMarketplaceOffersWorkflow(
  input: SyncMarketplaceOffersInput,
): Promise<void> {
  let offset = input.offset ?? 0;
  let cursor = input.cursor;
  let syncStartedAtIso = input.syncStartedAtIso;
  let pagesProcessed = 0;
  let hasMore = true;

  try {
    // Schedules are reconciled on worker startup and ensured explicitly on initial integration activation.
    if (
      input.ensureSchedule === true &&
      offset === 0 &&
      !cursor &&
      !syncStartedAtIso
    ) {
      await ensureOfferSyncScheduleActivity({
        integrationId: input.integrationId,
      });
    }

    while (hasMore && pagesProcessed < MAX_PAGES_PER_EXECUTION) {
      const result = await syncMarketplaceOffersPageActivity({
        integrationId: input.integrationId,
        syncRunId: input.syncRunId,
        offset,
        cursor,
        syncStartedAtIso,
      });
      syncStartedAtIso = result.syncStartedAtIso;
      hasMore = result.hasMore;
      offset = result.nextOffset;
      cursor = result.nextCursor;
      pagesProcessed += 1;
    }

    if (hasMore) {
      await continueAsNew<typeof syncMarketplaceOffersWorkflow>({
        integrationId: input.integrationId,
        syncRunId: input.syncRunId,
        offset,
        cursor,
        syncStartedAtIso,
      });
      return;
    }

    if (syncStartedAtIso) {
      await archiveMissingMarketplaceOffersActivity({
        integrationId: input.integrationId,
        syncStartedAtIso,
      });
    }

    if (input.syncRunId) {
      await completeMarketplaceOfferSyncRunActivity({
        syncRunId: input.syncRunId,
      });
    }
  } catch (err: unknown) {
    if (err instanceof ContinueAsNew) {
      throw err;
    }
    if (input.syncRunId) {
      const message = extractWorkflowErrorMessage(err);
      await failMarketplaceOfferSyncRunActivity({
        syncRunId: input.syncRunId,
        error: message,
      });
    }
    throw err;
  }
}
