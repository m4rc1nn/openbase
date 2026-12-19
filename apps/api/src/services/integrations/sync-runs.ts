import { and, desc, eq, inArray } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  orderSyncRuns,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import { sanitizeErrorMessage } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  IntegrationStatus,
  IntegrationType,
  OUTBOX_WORKFLOW_MAP,
  OrderSyncRunStatus,
  OrderSyncTriggerSource,
  type ListOrderSyncRunsResponse,
  type OrderSyncRun,
  type SyncIntegrationResponse,
  type SyncIntegrationStatusResponse,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import type { TemporalWorkflowInspector } from "../../lib/temporal-status";
import type { DbTransaction } from "./parent-binding";

function sanitizeSyncErrorMessage(raw: string): string {
  return sanitizeErrorMessage(raw, "Order synchronization failed.", 500);
}

function toOrderSyncRunStatus(status: string): OrderSyncRunStatus {
  switch (status) {
    case "RUNNING":
      return OrderSyncRunStatus.RUNNING;
    case "COMPLETED":
      return OrderSyncRunStatus.COMPLETED;
    case "FAILED":
      return OrderSyncRunStatus.FAILED;
    default:
      return OrderSyncRunStatus.PENDING;
  }
}

function toOrderSyncTriggerSource(source: string): OrderSyncTriggerSource {
  switch (source) {
    case "INITIAL":
      return OrderSyncTriggerSource.INITIAL;
    case "SCHEDULED":
      return OrderSyncTriggerSource.SCHEDULED;
    default:
      return OrderSyncTriggerSource.MANUAL;
  }
}

function toOrderSyncRunDto(
  row: typeof orderSyncRuns.$inferSelect,
): OrderSyncRun {
  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    outboxEventId: row.outboxEventId,
    workflowId: row.workflowId,
    triggerSource: toOrderSyncTriggerSource(row.triggerSource),
    status: toOrderSyncRunStatus(row.status),
    fetchedCount: row.fetchedCount,
    persistedCount: row.persistedCount,
    pagesProcessed: row.pagesProcessed,
    lastProcessedCursor: row.lastProcessedCursor,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type DbReadWrite = Pick<DbClient, "select" | "update">;

/**
 * Reconciles active (`PENDING` or `RUNNING`) order sync runs for an integration
 * against authoritative outbox and Temporal execution state rather than fixed
 * wall-clock cutoffs. Every recovery update is conditional on the current run
 * status to avoid racing with concurrent dispatcher or worker transitions.
 */
export async function reconcileActiveOrderSyncRuns(
  db: DbReadWrite,
  accountId: string,
  integrationId: string,
  temporalInspector?: TemporalWorkflowInspector,
): Promise<void> {
  const activeRuns = await db
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.accountId, accountId),
        eq(orderSyncRuns.integrationId, integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );

  if (activeRuns.length === 0) {
    return;
  }

  const now = new Date();

  for (const run of activeRuns) {
    if (run.status === "PENDING") {
      const [outboxRow] = run.outboxEventId
        ? await db
            .select({
              id: outboxEvents.id,
              status: outboxEvents.status,
              lastError: outboxEvents.lastError,
            })
            .from(outboxEvents)
            .where(eq(outboxEvents.id, run.outboxEventId))
            .limit(1)
        : await db
            .select({
              id: outboxEvents.id,
              status: outboxEvents.status,
              lastError: outboxEvents.lastError,
            })
            .from(outboxEvents)
            .where(
              and(
                eq(outboxEvents.accountId, accountId),
                eq(outboxEvents.aggregateType, "order_sync_run"),
                eq(outboxEvents.aggregateId, run.id),
              ),
            )
            .limit(1);

      if (!outboxRow) {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "OUTBOX_EVENT_MISSING",
            errorMessage:
              "Outbox dispatch event for this order sync run is missing and cannot be recovered.",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "PENDING"),
            ),
          );
        continue;
      }

      if (outboxRow.status === "FAILED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "OUTBOX_DISPATCH_FAILED",
            errorMessage: sanitizeSyncErrorMessage(
              outboxRow.lastError ??
                "Failed to dispatch order sync workflow to Temporal.",
            ),
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "PENDING"),
            ),
          );
        continue;
      }

      if (
        outboxRow.status === "PROCESSED" &&
        run.workflowId &&
        temporalInspector
      ) {
        const execution = await temporalInspector.describeWorkflow(
          run.workflowId,
        );
        if (execution.kind === "FAILED") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "FAILED",
              errorCode: execution.errorCode,
              errorMessage: sanitizeSyncErrorMessage(execution.errorMessage),
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        } else if (execution.kind === "NOT_FOUND") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "FAILED",
              errorCode: "WORKFLOW_NOT_FOUND",
              errorMessage:
                "Dispatched Temporal workflow execution was not found.",
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        } else if (execution.kind === "COMPLETED") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "COMPLETED",
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        }
      }

      continue;
    }

    if (run.status === "RUNNING" && run.workflowId && temporalInspector) {
      const execution = await temporalInspector.describeWorkflow(
        run.workflowId,
      );
      if (execution.kind === "FAILED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: execution.errorCode,
            errorMessage: sanitizeSyncErrorMessage(execution.errorMessage),
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      } else if (execution.kind === "NOT_FOUND") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "WORKFLOW_NOT_FOUND",
            errorMessage:
              "Temporal workflow execution for this order sync run is no longer present.",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      } else if (execution.kind === "COMPLETED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "COMPLETED",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      }
    }
  }
}

export async function enqueueOrderSyncRunInTx(
  tx: DbTransaction,
  accountId: string,
  integrationId: string,
  triggerSource: "MANUAL" | "INITIAL",
): Promise<{ run: typeof orderSyncRuns.$inferSelect; created: boolean }> {
  const [existingActive] = await tx
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.accountId, accountId),
        eq(orderSyncRuns.integrationId, integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    )
    .orderBy(desc(orderSyncRuns.createdAt))
    .limit(1);

  if (existingActive) {
    return { run: existingActive, created: false };
  }

  // Partial unique index `order_sync_runs_active_integration_uidx` prevents concurrent active runs.
  // `onConflictDoNothing()` handles concurrent inserts gracefully without aborting the transaction.
  const [insertedRun] = await tx
    .insert(orderSyncRuns)
    .values({
      accountId,
      integrationId,
      triggerSource,
      status: "PENDING",
    })
    .onConflictDoNothing()
    .returning();

  if (!insertedRun) {
    const [concurrentActive] = await tx
      .select()
      .from(orderSyncRuns)
      .where(
        and(
          eq(orderSyncRuns.accountId, accountId),
          eq(orderSyncRuns.integrationId, integrationId),
          inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
        ),
      )
      .orderBy(desc(orderSyncRuns.createdAt))
      .limit(1);

    if (!concurrentActive) {
      throw new Error("Failed to create or locate active order sync run.");
    }
    return { run: concurrentActive, created: false };
  }

  const workflowId = `sync-orders:${insertedRun.id}`;
  const [outboxRow] = await tx
    .insert(outboxEvents)
    .values({
      accountId,
      eventType: OUTBOX_WORKFLOW_MAP.syncOrdersWorkflow,
      aggregateType: "order_sync_run",
      aggregateId: insertedRun.id,
      deduplicationKey: workflowId,
      payload: {
        integrationId,
        syncRunId: insertedRun.id,
        ...(triggerSource === "INITIAL" ? { ensureSchedule: true } : {}),
      },
    })
    .returning({ id: outboxEvents.id });

  if (!outboxRow) {
    throw new Error("Failed to enqueue order sync outbox event.");
  }

  const [linkedRun] = await tx
    .update(orderSyncRuns)
    .set({
      outboxEventId: outboxRow.id,
      workflowId,
      updatedAt: new Date(),
    })
    .where(eq(orderSyncRuns.id, insertedRun.id))
    .returning();

  return {
    run: linkedRun ?? {
      ...insertedRun,
      outboxEventId: outboxRow.id,
      workflowId,
    },
    created: true,
  };
}

export async function enqueueInitialMarketplaceSyncsInTx(
  tx: DbTransaction,
  accountId: string,
  integrationId: string,
): Promise<void> {
  await enqueueOrderSyncRunInTx(tx, accountId, integrationId, "INITIAL");
  await tx.insert(outboxEvents).values({
    accountId,
    eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
    aggregateType: "integration",
    aggregateId: integrationId,
    deduplicationKey: `sync-marketplace-offers:initial:${integrationId}`,
    payload: {
      integrationId,
      ensureSchedule: true,
    },
  });
}

export async function triggerOrderSyncOperation(
  db: DbClient,
  temporalInspector: TemporalWorkflowInspector | undefined,
  auth: AuthContext,
  id: string,
): Promise<SyncIntegrationResponse> {
  const [existing] = await db
    .select({
      id: integrations.id,
      type: integrations.type,
      status: integrations.status,
      provider: integrations.provider,
    })
    .from(integrations)
    .where(
      and(eq(integrations.id, id), eq(integrations.accountId, auth.accountId)),
    )
    .limit(1);

  if (!existing) {
    throw new NotFoundError(`Integration '${id}' was not found.`);
  }

  if (existing.type !== IntegrationType.MARKETPLACE) {
    throw new UnprocessableEntityError(
      `Integration '${id}' is of type '${existing.type}'; only MARKETPLACE integrations support order sync.`,
    );
  }

  if (existing.status !== IntegrationStatus.ACTIVE) {
    throw new UnprocessableEntityError(`Integration '${id}' is not active.`);
  }

  // Reconcile outside the transaction so we never hold a DB tx open across Temporal RPCs.
  await reconcileActiveOrderSyncRuns(
    db,
    auth.accountId,
    existing.id,
    temporalInspector,
  );

  const { run } = await db.transaction(async (tx) => {
    const result = await enqueueOrderSyncRunInTx(
      tx,
      auth.accountId,
      existing.id,
      "MANUAL",
    );

    if (result.created) {
      await tx.insert(auditLogs).values({
        accountId: auth.accountId,
        actorId: auth.actorId,
        actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
        action: "INTEGRATION_SYNC_TRIGGERED",
        resource: "integration",
        resourceId: existing.id,
        changes: {
          provider: existing.provider,
          syncRunId: result.run.id,
          outboxEventId: result.run.outboxEventId,
          workflowId: result.run.workflowId,
        },
      });
    }

    return result;
  });

  return toOrderSyncRunDto(run);
}

export async function listOrderSyncRunsOperation(
  db: DbClient,
  temporalInspector: TemporalWorkflowInspector | undefined,
  auth: AuthContext,
  id: string,
  limit: number = 10,
): Promise<ListOrderSyncRunsResponse> {
  const [existing] = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(eq(integrations.id, id), eq(integrations.accountId, auth.accountId)),
    )
    .limit(1);

  if (!existing) {
    throw new NotFoundError(`Integration '${id}' was not found.`);
  }

  await reconcileActiveOrderSyncRuns(db, auth.accountId, id, temporalInspector);

  const rows = await db
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.accountId, auth.accountId),
        eq(orderSyncRuns.integrationId, id),
      ),
    )
    .orderBy(desc(orderSyncRuns.createdAt))
    .limit(limit);

  return {
    data: rows.map(toOrderSyncRunDto),
  };
}

export async function getOrderSyncStatusOperation(
  db: DbClient,
  temporalInspector: TemporalWorkflowInspector | undefined,
  auth: AuthContext,
  id: string,
  syncRunId: string,
): Promise<SyncIntegrationStatusResponse> {
  const [existing] = await db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(eq(integrations.id, id), eq(integrations.accountId, auth.accountId)),
    )
    .limit(1);

  if (!existing) {
    throw new NotFoundError(`Integration '${id}' was not found.`);
  }

  await reconcileActiveOrderSyncRuns(db, auth.accountId, id, temporalInspector);

  const [run] = await db
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.id, syncRunId),
        eq(orderSyncRuns.accountId, auth.accountId),
        eq(orderSyncRuns.integrationId, id),
      ),
    )
    .limit(1);

  if (!run) {
    throw new NotFoundError(
      `Order sync run '${syncRunId}' for integration '${id}' was not found.`,
    );
  }

  return toOrderSyncRunDto(run);
}
