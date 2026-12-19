import { ApplicationFailure } from "@temporalio/activity";
import {
  and,
  eq,
  inArray,
  integrations,
  orderSyncRuns,
  sql,
} from "@openbase/database";
import { loadEnv } from "../../config/env";
import { registerOrderSyncSchedule } from "../../scheduler";
import type { ActivityContext } from "../context";
import { sanitizeOrderSyncErrorMessage } from "./status-resolution";
import type {
  CompleteOrderSyncRunActivityInput,
  EnsureOrderSyncScheduleActivityInput,
  FailOrderSyncRunActivityInput,
  MarkIntegrationSyncedActivityInput,
  RecordOrderSyncPageProgressActivityInput,
  StartOrderSyncRunActivityInput,
  StartOrderSyncRunActivityOutput,
} from "./types";

export async function markIntegrationSynced(
  context: ActivityContext,
  input: MarkIntegrationSyncedActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  const syncedAt = input.syncedAtIso ? new Date(input.syncedAtIso) : new Date();
  await db
    .update(integrations)
    .set({
      lastSyncAt: syncedAt,
      updatedAt: syncedAt,
    })
    .where(eq(integrations.id, input.integrationId));
}

export async function ensureOrderSyncSchedule(
  context: ActivityContext,
  input: EnsureOrderSyncScheduleActivityInput,
): Promise<void> {
  if (!context.getTemporalClient) {
    return;
  }

  const env = loadEnv();
  const client = await context.getTemporalClient();
  await registerOrderSyncSchedule({
    client,
    integrationId: input.integrationId,
    intervalMinutes: env.ORDER_SYNC_INTERVAL_MINUTES,
    taskQueue: env.TEMPORAL_TASK_QUEUE,
  });
}

export async function startOrderSyncRun(
  context: ActivityContext,
  input: StartOrderSyncRunActivityInput,
): Promise<StartOrderSyncRunActivityOutput> {
  const { db } = context;
  if (!db) {
    return { syncRunId: input.syncRunId, skipped: false };
  }

  const now = new Date();

  if (input.syncRunId) {
    await db
      .update(orderSyncRuns)
      .set({
        status: "RUNNING",
        workflowId: input.workflowId,
        startedAt: sql`COALESCE(${orderSyncRuns.startedAt}, ${now.toISOString()}::timestamptz)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(orderSyncRuns.id, input.syncRunId),
          eq(orderSyncRuns.integrationId, input.integrationId),
          inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
        ),
      );

    return { syncRunId: input.syncRunId, skipped: false };
  }

  const [integration] = await db
    .select({
      id: integrations.id,
      accountId: integrations.accountId,
      status: integrations.status,
      type: integrations.type,
    })
    .from(integrations)
    .where(eq(integrations.id, input.integrationId))
    .limit(1);

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE" || integration.type !== "MARKETPLACE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not an active marketplace integration.`,
      "InactiveIntegrationError",
    );
  }

  // Partial unique index `order_sync_runs_active_integration_uidx` prevents overlapping active runs.
  // If a manual/initial run is already active, skip this scheduled tick cleanly without failing the schedule.
  const [inserted] = await db
    .insert(orderSyncRuns)
    .values({
      accountId: integration.accountId,
      integrationId: integration.id,
      workflowId: input.workflowId,
      triggerSource: "SCHEDULED",
      status: "RUNNING",
      startedAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: orderSyncRuns.id });

  if (!inserted) {
    return { syncRunId: undefined, skipped: true };
  }

  return { syncRunId: inserted.id, skipped: false };
}

export async function recordOrderSyncPageProgress(
  context: ActivityContext,
  input: RecordOrderSyncPageProgressActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      fetchedCount: sql`${orderSyncRuns.fetchedCount} + ${input.fetchedDelta}`,
      persistedCount: sql`${orderSyncRuns.persistedCount} + ${input.persistedDelta}`,
      pagesProcessed: sql`${orderSyncRuns.pagesProcessed} + 1`,
      lastProcessedCursor: input.lastProcessedCursor,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        eq(orderSyncRuns.integrationId, input.integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}

export async function completeOrderSyncRun(
  context: ActivityContext,
  input: CompleteOrderSyncRunActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      status: "COMPLETED",
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}

export async function failOrderSyncRun(
  context: ActivityContext,
  input: FailOrderSyncRunActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) return;

  const now = new Date();
  await db
    .update(orderSyncRuns)
    .set({
      status: "FAILED",
      errorCode: input.errorCode.slice(0, 120),
      errorMessage: sanitizeOrderSyncErrorMessage(input.errorMessage),
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orderSyncRuns.id, input.syncRunId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );
}
