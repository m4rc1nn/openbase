import { eq, sql } from "drizzle-orm";
import type { Client as TemporalClient } from "@temporalio/client";
import { outboxEvents, type DbClient } from "@openbase/database";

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
  markProcessed(id: string): Promise<void>;
  scheduleRetry(
    id: string,
    retryCount: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void>;
  markFailed(id: string, retryCount: number, lastError: string): Promise<void>;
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

function toClaimedOutboxEvent(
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
        const result = await tx.execute(sql`
          WITH candidates AS (
            SELECT id
            FROM outbox_events
            WHERE (status = 'PENDING' AND next_attempt_at <= NOW())
               OR (status = 'PROCESSING' AND locked_until < NOW())
            ORDER BY next_attempt_at ASC, created_at ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE outbox_events AS o
          SET status = 'PROCESSING',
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
          }
        }
        return events;
      });
    },

    async markProcessed(id: string): Promise<void> {
      await db
        .update(outboxEvents)
        .set({
          status: "PROCESSED",
          processedAt: new Date(),
          lockedBy: null,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(outboxEvents.id, id));
    },

    async scheduleRetry(
      id: string,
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
        .where(eq(outboxEvents.id, id));
    },

    async markFailed(
      id: string,
      retryCount: number,
      lastError: string,
    ): Promise<void> {
      await db
        .update(outboxEvents)
        .set({
          status: "FAILED",
          retryCount,
          lastError,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(outboxEvents.id, id));
    },
  };
}

export function createTemporalDispatchHandler(
  temporalClient: TemporalClient,
  defaultTaskQueue: string,
): DispatchEventHandler {
  return async (event: ClaimedOutboxEvent): Promise<void> => {
    const workflowId =
      event.deduplicationKey ??
      `outbox:${event.eventType}:${event.aggregateType}:${event.aggregateId}`;

    const workflowType =
      typeof event.payload.workflowType === "string"
        ? event.payload.workflowType
        : event.eventType;

    const taskQueue =
      typeof event.payload.taskQueue === "string"
        ? event.payload.taskQueue
        : defaultTaskQueue;

    const args = Array.isArray(event.payload.args)
      ? event.payload.args
      : [event.payload];

    try {
      await temporalClient.workflow.start(workflowType, {
        workflowId,
        taskQueue,
        args,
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
      await this.store.markProcessed(event.id);
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : "Unknown dispatch error";
      const nextRetryCount = event.retryCount + 1;

      if (nextRetryCount >= event.maxAttempts) {
        await this.store.markFailed(event.id, nextRetryCount, errorMessage);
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
        nextRetryCount,
        nextAttemptAt,
        errorMessage,
      );
    }
  }
}
