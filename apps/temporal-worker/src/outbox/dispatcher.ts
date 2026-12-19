import { and, eq, sql } from "drizzle-orm";
import type { Client as TemporalClient } from "@temporalio/client";
import { resolveWorkflowForOutboxEvent } from "@openbase/contracts";
import { sanitizeErrorMessage } from "@openbase/security";
import {
  outboxEvents,
  marketplaceOfferSyncRuns,
  orderSyncRuns,
  type DbClient,
} from "@openbase/database";

export interface ClaimedOutboxEvent {
  id: string;
  accountId: string | null;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  retryCount: number;
  maxAttempts: number;
  deduplicationKey: string | null;
}

export interface OutboxStore {
  claimEvents(
    workerId: string,
    batchSize: number,
    leaseDurationMs: number,
  ): Promise<ClaimedOutboxEvent[]>;
  markProcessed(id: string, workerId: string): Promise<void>;
  scheduleRetry(
    id: string,
    workerId: string,
    retryCount: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void>;
  markFailed(
    id: string,
    workerId: string,
    retryCount: number,
    lastError: string,
  ): Promise<void>;
}

export interface OutboxDispatcherConfig {
  workerId: string;
  batchSize: number;
  concurrency: number;
  leaseDurationMs: number;
  dispatchTimeoutMs: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  taskQueue: string;
}

export type DispatchEventHandler = (
  event: ClaimedOutboxEvent,
  signal: AbortSignal,
) => Promise<void>;

export function calculateBackoffDelayMs(
  retryCount: number,
  baseIntervalMs: number,
  maxIntervalMs: number,
  randomFn: () => number = Math.random,
): number {
  const backoff = Math.min(baseIntervalMs * 2 ** retryCount, maxIntervalMs);
  return Math.round(backoff * (0.5 + randomFn()));
}

export function isAlreadyStartedError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const name = err.name.toLowerCase();
  const message = err.message.toLowerCase();
  return (
    name.includes("already") ||
    message.includes("already started") ||
    message.includes("already running") ||
    message.includes("already exists")
  );
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toClaimedOutboxEvent(
  row: Record<string, unknown>,
): ClaimedOutboxEvent | undefined {
  if (
    typeof row.id !== "string" ||
    typeof row.eventType !== "string" ||
    typeof row.aggregateType !== "string" ||
    typeof row.aggregateId !== "string" ||
    !isJsonRecord(row.payload) ||
    typeof row.retryCount !== "number" ||
    typeof row.maxAttempts !== "number"
  ) {
    return undefined;
  }

  return {
    id: row.id,
    accountId: typeof row.accountId === "string" ? row.accountId : null,
    eventType: row.eventType,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    payload: row.payload,
    retryCount: row.retryCount,
    maxAttempts: row.maxAttempts,
    deduplicationKey:
      typeof row.deduplicationKey === "string" ? row.deduplicationKey : null,
  };
}

export function createDrizzleOutboxStore(db: DbClient): OutboxStore {
  return {
    async claimEvents(
      workerId: string,
      batchSize: number,
      leaseDurationMs: number,
    ): Promise<ClaimedOutboxEvent[]> {
      return db.transaction(async (tx) => {
        const leaseSeconds = Math.ceil(leaseDurationMs / 1000);
        // Dead-letter poison-pill events whose lease expired at or above max_attempts
        const deadLettered = await tx.execute(sql`
          UPDATE outbox_events
          SET status = 'DEAD_LETTER',
              retry_count = retry_count + 1,
              locked_by = NULL,
              locked_until = NULL,
              last_error = COALESCE(last_error, 'Lease expired after max attempts'),
              updated_at = NOW()
          WHERE status = 'PROCESSING'
            AND locked_until < NOW()
            AND retry_count + 1 >= max_attempts
          RETURNING id, aggregate_type AS "aggregateType", aggregate_id AS "aggregateId", last_error AS "lastError"
        `);

        const now = new Date();
        for (const dl of deadLettered) {
          const aggregateType = dl.aggregateType;
          const aggregateId = dl.aggregateId;
          const lastError =
            typeof dl.lastError === "string" && dl.lastError.length > 0
              ? dl.lastError
              : "Lease expired after max attempts";
          if (
            typeof aggregateId !== "string" ||
            aggregateId.trim().length === 0
          ) {
            continue;
          }
          if (aggregateType === "marketplace_offer_sync_run") {
            await tx
              .update(marketplaceOfferSyncRuns)
              .set({
                status: "FAILED",
                error: lastError,
                completedAt: now,
                updatedAt: now,
              })
              .where(
                and(
                  eq(marketplaceOfferSyncRuns.id, aggregateId),
                  sql`${marketplaceOfferSyncRuns.status} IN ('PENDING', 'RUNNING')`,
                ),
              );
          } else if (aggregateType === "order_sync_run") {
            const sanitizedError = sanitizeErrorMessage(
              lastError,
              "Order synchronization failed.",
              500,
            );
            await tx
              .update(orderSyncRuns)
              .set({
                status: "FAILED",
                errorCode: "OUTBOX_DEAD_LETTER",
                errorMessage: sanitizedError,
                completedAt: now,
                updatedAt: now,
              })
              .where(
                and(
                  eq(orderSyncRuns.id, aggregateId),
                  eq(orderSyncRuns.status, "PENDING"),
                ),
              );
          }
        }

        const result = await tx.execute(sql`
          WITH candidates AS (
            SELECT id
            FROM outbox_events
            WHERE (status = 'PENDING' AND next_attempt_at <= NOW())
               OR (status = 'PROCESSING' AND locked_until < NOW() AND retry_count + 1 < max_attempts)
            ORDER BY next_attempt_at ASC, created_at ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE outbox_events AS o
          SET status = 'PROCESSING',
              retry_count = CASE
                WHEN o.status = 'PROCESSING' THEN o.retry_count + 1
                ELSE o.retry_count
              END,
              locked_by = ${workerId},
              locked_until = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
              updated_at = NOW()
          FROM candidates
          WHERE o.id = candidates.id
          RETURNING
            o.id,
            o.account_id AS "accountId",
            o.event_type AS "eventType",
            o.aggregate_type AS "aggregateType",
            o.aggregate_id AS "aggregateId",
            o.payload,
            o.retry_count AS "retryCount",
            o.max_attempts AS "maxAttempts",
            o.deduplication_key AS "deduplicationKey"
        `);

        const events: ClaimedOutboxEvent[] = [];
        for (const row of result) {
          const event = toClaimedOutboxEvent(row);
          if (event) {
            events.push(event);
          } else if (typeof row.id === "string") {
            await tx
              .update(outboxEvents)
              .set({
                status: "FAILED",
                lastError:
                  "Malformed outbox event row: failed structural validation during claim.",
                lockedBy: null,
                lockedUntil: null,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(outboxEvents.id, row.id),
                  eq(outboxEvents.lockedBy, workerId),
                ),
              );
          }
        }
        return events;
      });
    },

    async markProcessed(id: string, workerId: string): Promise<void> {
      await db
        .update(outboxEvents)
        .set({
          status: "PROCESSED",
          processedAt: new Date(),
          lockedBy: null,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(
          and(eq(outboxEvents.id, id), eq(outboxEvents.lockedBy, workerId)),
        );
    },

    async scheduleRetry(
      id: string,
      workerId: string,
      retryCount: number,
      nextAttemptAt: Date,
      lastError: string,
    ): Promise<void> {
      await db
        .update(outboxEvents)
        .set({
          status: "PENDING",
          retryCount,
          nextAttemptAt,
          lastError,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(
          and(eq(outboxEvents.id, id), eq(outboxEvents.lockedBy, workerId)),
        );
    },

    async markFailed(
      id: string,
      workerId: string,
      retryCount: number,
      lastError: string,
    ): Promise<void> {
      const now = new Date();
      const [failedRow] = await db
        .update(outboxEvents)
        .set({
          status: "FAILED",
          retryCount,
          lastError,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: now,
        })
        .where(
          and(eq(outboxEvents.id, id), eq(outboxEvents.lockedBy, workerId)),
        )
        .returning({
          aggregateType: outboxEvents.aggregateType,
          aggregateId: outboxEvents.aggregateId,
        });

      if (failedRow?.aggregateType === "marketplace_offer_sync_run") {
        await db
          .update(marketplaceOfferSyncRuns)
          .set({
            status: "FAILED",
            error: lastError,
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(marketplaceOfferSyncRuns.id, failedRow.aggregateId),
              sql`${marketplaceOfferSyncRuns.status} IN ('PENDING', 'RUNNING')`,
            ),
          );
      }

      if (failedRow?.aggregateType === "order_sync_run") {
        const sanitizedError = sanitizeErrorMessage(
          lastError,
          "Order synchronization failed.",
          500,
        );
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "OUTBOX_DISPATCH_FAILED",
            errorMessage: sanitizedError,
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, failedRow.aggregateId),
              eq(orderSyncRuns.status, "PENDING"),
            ),
          );
      }
    },
  };
}

export function createTemporalDispatchHandler(
  temporalClient: TemporalClient,
  defaultTaskQueue: string,
): DispatchEventHandler {
  return async (
    event: ClaimedOutboxEvent,
    signal: AbortSignal,
  ): Promise<void> => {
    if (signal.aborted) {
      throw new Error("Outbox dispatch aborted before Temporal start.");
    }

    const workflowId =
      event.deduplicationKey ??
      `outbox:${event.eventType}:${event.aggregateType}:${event.aggregateId}:${event.id}`;

    const workflowType =
      resolveWorkflowForOutboxEvent(event.eventType) ??
      (typeof event.payload.workflowType === "string"
        ? resolveWorkflowForOutboxEvent(event.payload.workflowType)
        : undefined);

    if (!workflowType) {
      throw new Error(
        `Unknown outbox eventType '${event.eventType}': no registered Temporal workflow.`,
      );
    }

    const taskQueue =
      typeof event.payload.taskQueue === "string"
        ? event.payload.taskQueue
        : defaultTaskQueue;

    const args = Array.isArray(event.payload.args)
      ? event.payload.args
      : [event.payload];

    try {
      const startPromise =
        workflowType === "syncInventoryWorkflow" &&
        typeof event.payload.listingId === "string" &&
        typeof event.payload.integrationId === "string"
          ? temporalClient.workflow.signalWithStart(workflowType, {
              workflowId: `sync-inventory:${event.payload.integrationId}:${event.payload.listingId}`,
              taskQueue,
              args: [
                {
                  integrationId: event.payload.integrationId,
                  listingId: event.payload.listingId,
                  variantId:
                    typeof event.payload.variantId === "string"
                      ? event.payload.variantId
                      : undefined,
                  requestedRevision:
                    typeof event.payload.requestedRevision === "number"
                      ? event.payload.requestedRevision
                      : 0,
                },
              ],
              signal: "notifyRevision",
              signalArgs: [
                typeof event.payload.requestedRevision === "number"
                  ? event.payload.requestedRevision
                  : 0,
              ],
            })
          : temporalClient.workflow.start(workflowType, {
              workflowId,
              taskQueue,
              args,
            });

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          reject(new Error("Outbox dispatch aborted during Temporal start."));
        };

        if (signal.aborted) {
          onAbort();
          return;
        }

        signal.addEventListener("abort", onAbort, { once: true });
        startPromise.then(
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
          (err: unknown) => {
            signal.removeEventListener("abort", onAbort);
            reject(err);
          },
        );
      });
    } catch (err: unknown) {
      if (isAlreadyStartedError(err)) {
        return;
      }
      throw err;
    }
  };
}

async function runWithTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Outbox dispatch timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export class OutboxDispatcher {
  private readonly store: OutboxStore;
  private readonly dispatchEvent: DispatchEventHandler;
  private readonly config: OutboxDispatcherConfig;
  private readonly randomFn: () => number;

  constructor(options: {
    store: OutboxStore;
    dispatchEvent: DispatchEventHandler;
    config: OutboxDispatcherConfig;
    randomFn?: () => number;
  }) {
    this.store = options.store;
    this.dispatchEvent = options.dispatchEvent;
    this.config = options.config;
    this.randomFn = options.randomFn ?? Math.random;
  }

  async runOnce(): Promise<number> {
    const claimed = await this.store.claimEvents(
      this.config.workerId,
      this.config.batchSize,
      this.config.leaseDurationMs,
    );

    if (claimed.length === 0) {
      return 0;
    }

    let index = 0;
    const workerCount = Math.min(this.config.concurrency, claimed.length);

    const workers = Array.from({ length: workerCount }, async () => {
      while (index < claimed.length) {
        const current = claimed[index];
        index += 1;
        if (!current) {
          continue;
        }
        await this.processEvent(current);
      }
    });

    await Promise.all(workers);
    return claimed.length;
  }

  private async processEvent(event: ClaimedOutboxEvent): Promise<void> {
    try {
      await runWithTimeout(
        (signal) => this.dispatchEvent(event, signal),
        this.config.dispatchTimeoutMs,
      );
      await this.store.markProcessed(event.id, this.config.workerId);
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : "Unknown dispatch error";
      const nextRetryCount = event.retryCount + 1;

      if (nextRetryCount >= event.maxAttempts) {
        await this.store.markFailed(
          event.id,
          this.config.workerId,
          nextRetryCount,
          errorMessage,
        );
        return;
      }

      const delayMs = calculateBackoffDelayMs(
        event.retryCount,
        this.config.backoffBaseMs,
        this.config.backoffMaxMs,
        this.randomFn,
      );
      const nextAttemptAt = new Date(Date.now() + delayMs);

      await this.store.scheduleRetry(
        event.id,
        this.config.workerId,
        nextRetryCount,
        nextAttemptAt,
        errorMessage,
      );
    }
  }
}
