import {
  ContinueAsNew,
  continueAsNew,
  proxyActivities,
  workflowInfo,
} from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface SyncOrdersInput {
  integrationId: string;
  syncRunId?: string;
  sinceIso?: string;
  cursor?: string;
  pageIndex?: number;
  totalFetched?: number;
  totalPages?: number;
  persistedCount?: number;
  ensureSchedule?: boolean;
}

export interface SyncOrdersResult {
  integrationId: string;
  syncRunId?: string;
  skipped?: boolean;
  totalFetched: number;
  totalPages: number;
  persistedCount: number;
  completedAt: string;
}

const MAX_PAGES_PER_EXECUTION = 10;

const {
  startOrderSyncRunActivity,
  syncOrdersPageActivity,
  completeOrderSyncRunActivity,
  failOrderSyncRunActivity,
  markIntegrationSyncedActivity,
  ensureOrderSyncScheduleActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  heartbeatTimeout: "30 seconds",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "SchemaValidationError",
      "NotFoundError",
      "InactiveIntegrationError",
      "UnsupportedProviderError",
    ],
  },
});

function readOptionalStringProp(
  value: unknown,
  key: string,
): string | undefined {
  if (typeof value !== "object" || value === null || !(key in value)) {
    return undefined;
  }
  const prop = Reflect.get(value, key);
  return typeof prop === "string" && prop.trim().length > 0
    ? prop.trim()
    : undefined;
}

const CANONICAL_SYNC_ERROR_CODES: Readonly<Record<string, string>> = {
  IntegrationAuthenticationError: "INTEGRATION_AUTH_ERROR",
  IntegrationAuthorizationError: "INTEGRATION_FORBIDDEN",
  IntegrationNotFoundError: "INTEGRATION_NOT_FOUND",
  IntegrationRateLimitError: "INTEGRATION_RATE_LIMIT",
  IntegrationValidationError: "INTEGRATION_VALIDATION_ERROR",
  IntegrationApiError: "INTEGRATION_API_ERROR",
  IntegrationError: "INTEGRATION_ERROR",
  INTEGRATION_AUTH_ERROR: "INTEGRATION_AUTH_ERROR",
  INTEGRATION_FORBIDDEN: "INTEGRATION_FORBIDDEN",
  INTEGRATION_NOT_FOUND: "INTEGRATION_NOT_FOUND",
  INTEGRATION_RATE_LIMIT: "INTEGRATION_RATE_LIMIT",
  INTEGRATION_VALIDATION_ERROR: "INTEGRATION_VALIDATION_ERROR",
  INTEGRATION_API_ERROR: "INTEGRATION_API_ERROR",
  INTEGRATION_ERROR: "INTEGRATION_ERROR",
  WORKFLOW_FAILED: "WORKFLOW_FAILED",
  WORKFLOW_TERMINATED: "WORKFLOW_TERMINATED",
  WORKFLOW_TIMED_OUT: "WORKFLOW_TIMED_OUT",
  WORKFLOW_CANCELLED: "WORKFLOW_CANCELLED",
  WORKFLOW_NOT_FOUND: "WORKFLOW_NOT_FOUND",
  OUTBOX_EVENT_MISSING: "OUTBOX_EVENT_MISSING",
  OUTBOX_DISPATCH_FAILED: "OUTBOX_DISPATCH_FAILED",
  OUTBOX_DEAD_LETTER: "OUTBOX_DEAD_LETTER",
  SYNC_WORKFLOW_ERROR: "SYNC_WORKFLOW_ERROR",
};

function normalizeSyncErrorCode(rawType: string | undefined): string {
  if (!rawType) {
    return "SYNC_WORKFLOW_ERROR";
  }
  const direct = CANONICAL_SYNC_ERROR_CODES[rawType];
  if (direct) {
    return direct;
  }
  if (rawType.endsWith("AuthenticationError")) {
    return "INTEGRATION_AUTH_ERROR";
  }
  if (rawType.endsWith("AuthorizationError")) {
    return "INTEGRATION_FORBIDDEN";
  }
  if (rawType.endsWith("RateLimitError")) {
    return "INTEGRATION_RATE_LIMIT";
  }
  if (rawType.endsWith("ValidationError")) {
    return "INTEGRATION_VALIDATION_ERROR";
  }
  if (rawType.endsWith("NotFoundError")) {
    return "INTEGRATION_NOT_FOUND";
  }
  if (rawType.endsWith("ApiError")) {
    return "INTEGRATION_API_ERROR";
  }
  return "SYNC_WORKFLOW_ERROR";
}

function extractWorkflowSyncError(err: unknown): {
  errorCode: string;
  errorMessage: string;
} {
  if (!(err instanceof Error)) {
    return {
      errorCode: "SYNC_WORKFLOW_ERROR",
      errorMessage: "Order synchronization failed.",
    };
  }

  const cause = err.cause;
  if (cause instanceof Error) {
    const nested = cause.cause;
    const causeType =
      readOptionalStringProp(cause, "type") ??
      (cause.name && cause.name !== "Error" ? cause.name : undefined);
    if (nested instanceof Error && nested.message) {
      const nestedType =
        readOptionalStringProp(nested, "type") ??
        (nested.name && nested.name !== "Error" ? nested.name : undefined);
      return {
        errorCode: normalizeSyncErrorCode(nestedType ?? causeType),
        errorMessage: `${cause.message}: ${nested.message}`,
      };
    }
    return {
      errorCode: normalizeSyncErrorCode(causeType),
      errorMessage: cause.message || err.message,
    };
  }

  const directType =
    readOptionalStringProp(err, "type") ??
    (err.name && err.name !== "Error" ? err.name : undefined);
  return {
    errorCode: normalizeSyncErrorCode(directType),
    errorMessage: err.message || "Order synchronization failed.",
  };
}

export async function syncOrdersWorkflow(
  input: SyncOrdersInput,
): Promise<SyncOrdersResult> {
  const { workflowId } = workflowInfo();
  let pageIndex = input.pageIndex ?? 0;
  let activeSyncRunId = input.syncRunId;

  if (pageIndex === 0) {
    const started = await startOrderSyncRunActivity({
      integrationId: input.integrationId,
      syncRunId: input.syncRunId,
      workflowId,
    });

    if (started.skipped) {
      return {
        integrationId: input.integrationId,
        skipped: true,
        totalFetched: 0,
        totalPages: 0,
        persistedCount: 0,
        completedAt: new Date().toISOString(),
      };
    }

    activeSyncRunId = started.syncRunId;
  }

  try {
    // Schedules are reconciled on worker startup and ensured explicitly on initial integration activation.
    if (input.ensureSchedule === true && pageIndex === 0) {
      await ensureOrderSyncScheduleActivity({
        integrationId: input.integrationId,
      });
    }

    let cursor = input.cursor;
    let sinceIso = input.sinceIso;
    let totalFetched = input.totalFetched ?? 0;
    let totalPages = input.totalPages ?? 0;
    let persistedCount = input.persistedCount ?? 0;
    let pagesInGeneration = 0;
    let hasMore = true;

    while (hasMore && pagesInGeneration < MAX_PAGES_PER_EXECUTION) {
      const page = await syncOrdersPageActivity({
        integrationId: input.integrationId,
        syncRunId: activeSyncRunId,
        sinceIso,
        cursor,
        pageIndex,
      });

      sinceIso = page.resolvedSinceIso;
      if (!page.alreadyRecorded) {
        totalPages += 1;
        totalFetched += page.fetchedCount;
        persistedCount += page.persistedCount;
      }

      cursor = page.nextCursor;
      hasMore = page.hasMore;
      pageIndex += 1;
      pagesInGeneration += 1;
    }

    if (hasMore) {
      await continueAsNew<typeof syncOrdersWorkflow>({
        integrationId: input.integrationId,
        syncRunId: activeSyncRunId,
        sinceIso,
        cursor,
        pageIndex,
        totalFetched,
        totalPages,
        persistedCount,
      });
      return {
        integrationId: input.integrationId,
        syncRunId: activeSyncRunId,
        totalFetched,
        totalPages,
        persistedCount,
        completedAt: new Date().toISOString(),
      };
    }

    const completedAt = new Date().toISOString();
    await markIntegrationSyncedActivity({
      integrationId: input.integrationId,
      syncedAtIso: completedAt,
    });

    if (activeSyncRunId) {
      await completeOrderSyncRunActivity({
        syncRunId: activeSyncRunId,
      });
    }

    return {
      integrationId: input.integrationId,
      syncRunId: activeSyncRunId,
      totalFetched,
      totalPages,
      persistedCount,
      completedAt,
    };
  } catch (err: unknown) {
    if (err instanceof ContinueAsNew) {
      throw err;
    }
    if (activeSyncRunId) {
      const { errorCode, errorMessage } = extractWorkflowSyncError(err);
      await failOrderSyncRunActivity({
        syncRunId: activeSyncRunId,
        errorCode,
        errorMessage,
      });
    }
    throw err;
  }
}
