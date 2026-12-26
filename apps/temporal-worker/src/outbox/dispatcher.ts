import { and, eq, sql } from "drizzle-orm";
import {
  WorkflowExecutionAlreadyStartedError,
  type Client as TemporalClient,
} from "@temporalio/client";
import {
  isOutboxEventType,
  OrderStatus,
  resolveWorkflowForOutboxEvent,
  SkuMappingPolicy,
  type FulfillOrderPackagePayload,
  type FulfillOrderWorkflowArg,
  type OrderStatusChangeOrigin,
  type OutboxEventType,
  type OutboxPayloadByEventType,
  type ShipmentPackageType,
} from "@openbase/contracts";
import { sanitizeErrorMessage } from "@openbase/security";
import {
  outboxEvents,
  marketplaceOfferSyncRuns,
  orderSyncRuns,
  type DbClient,
} from "@openbase/database";

export type ClaimedOutboxEvent = {
  [K in OutboxEventType]: {
    id: string;
    accountId: string | null;
    eventType: K;
    aggregateType: string;
    aggregateId: string;
    payload: OutboxPayloadByEventType[K];
    retryCount: number;
    maxAttempts: number;
    deduplicationKey: string | null;
  };
}[OutboxEventType];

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
  if (err instanceof WorkflowExecutionAlreadyStartedError) {
    return true;
  }
  if (typeof err === "object" && err !== null && "code" in err) {
    return err.code === 6;
  }
  return false;
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ORDER_STATUS_MAP: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.DELIVERED]: OrderStatus.DELIVERED,
  [OrderStatus.CANCELLED]: OrderStatus.CANCELLED,
  [OrderStatus.RETURNED]: OrderStatus.RETURNED,
};

const SKU_MAPPING_POLICY_MAP: Readonly<Record<string, SkuMappingPolicy>> = {
  [SkuMappingPolicy.GENERATE_INTERNAL]: SkuMappingPolicy.GENERATE_INTERNAL,
  [SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU]:
    SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU,
};

const ORDER_STATUS_ORIGIN_MAP: Readonly<
  Record<string, OrderStatusChangeOrigin>
> = {
  OPENBASE: "OPENBASE",
  WEBHOOK: "WEBHOOK",
  SYNC: "SYNC",
};

const SHIPMENT_PACKAGE_TYPE_MAP: Readonly<Record<string, ShipmentPackageType>> =
  {
    PACKAGE: "PACKAGE",
    DOX: "DOX",
    PALLET: "PALLET",
    OTHER: "OTHER",
  };

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function parseFulfillPackage(
  raw: unknown,
): FulfillOrderPackagePayload | undefined {
  if (!isJsonRecord(raw)) return undefined;
  const type =
    typeof raw.type === "string"
      ? SHIPMENT_PACKAGE_TYPE_MAP[raw.type]
      : undefined;
  if (
    !type ||
    typeof raw.weightKg !== "number" ||
    typeof raw.widthMm !== "number" ||
    typeof raw.heightMm !== "number" ||
    typeof raw.lengthMm !== "number"
  ) {
    return undefined;
  }
  const textOnLabel = readOptionalString(raw, "textOnLabel");
  return {
    type,
    weightKg: raw.weightKg,
    widthMm: raw.widthMm,
    heightMm: raw.heightMm,
    lengthMm: raw.lengthMm,
    ...(textOnLabel !== undefined ? { textOnLabel } : {}),
  };
}

function parseFulfillWorkflowArg(
  raw: unknown,
): FulfillOrderWorkflowArg | undefined {
  if (!isJsonRecord(raw) || typeof raw.orderId !== "string") {
    return undefined;
  }
  if (!isJsonRecord(raw.dimensions)) {
    return undefined;
  }
  const { weightKg, widthMm, heightMm, lengthMm } = raw.dimensions;
  if (
    typeof weightKg !== "number" ||
    typeof widthMm !== "number" ||
    typeof heightMm !== "number" ||
    typeof lengthMm !== "number"
  ) {
    return undefined;
  }
  let packages: FulfillOrderPackagePayload[] | undefined;
  if (raw.packages !== undefined) {
    if (!Array.isArray(raw.packages)) return undefined;
    packages = [];
    for (const pkg of raw.packages) {
      const parsed = parseFulfillPackage(pkg);
      if (!parsed) return undefined;
      packages.push(parsed);
    }
  }
  const courierIntegrationId = readOptionalString(raw, "courierIntegrationId");
  const courierProvider = readOptionalString(raw, "courierProvider");
  const codCurrency = readOptionalString(raw, "codCurrency");
  return {
    orderId: raw.orderId,
    ...(courierIntegrationId !== undefined ? { courierIntegrationId } : {}),
    ...(courierProvider !== undefined ? { courierProvider } : {}),
    dimensions: { weightKg, widthMm, heightMm, lengthMm },
    ...(packages !== undefined ? { packages } : {}),
    ...(typeof raw.codAmount === "number" ? { codAmount: raw.codAmount } : {}),
    ...(codCurrency !== undefined ? { codCurrency } : {}),
  };
}

export function toClaimedOutboxEvent(
  row: Record<string, unknown>,
): ClaimedOutboxEvent | undefined {
  if (
    typeof row.id !== "string" ||
    typeof row.eventType !== "string" ||
    !isOutboxEventType(row.eventType) ||
    typeof row.aggregateType !== "string" ||
    typeof row.aggregateId !== "string" ||
    !isJsonRecord(row.payload) ||
    typeof row.retryCount !== "number" ||
    typeof row.maxAttempts !== "number"
  ) {
    return undefined;
  }

  const base = {
    id: row.id,
    accountId: typeof row.accountId === "string" ? row.accountId : null,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    retryCount: row.retryCount,
    maxAttempts: row.maxAttempts,
    deduplicationKey:
      typeof row.deduplicationKey === "string" ? row.deduplicationKey : null,
  };
  const payload = row.payload;
  const taskQueue = readOptionalString(payload, "taskQueue");
  const taskQueueField = taskQueue !== undefined ? { taskQueue } : {};

  switch (row.eventType) {
    case "fulfillOrderWorkflow": {
      if (
        payload.workflowType !== "fulfillOrderWorkflow" ||
        typeof payload.requestHash !== "string" ||
        (payload.courierIntegrationId !== null &&
          typeof payload.courierIntegrationId !== "string") ||
        !Array.isArray(payload.args) ||
        payload.args.length !== 1
      ) {
        return undefined;
      }
      const arg = parseFulfillWorkflowArg(payload.args[0]);
      if (!arg) return undefined;
      return {
        ...base,
        eventType: "fulfillOrderWorkflow",
        payload: {
          workflowType: "fulfillOrderWorkflow",
          requestHash: payload.requestHash,
          courierIntegrationId: payload.courierIntegrationId,
          args: [arg],
          ...taskQueueField,
        },
      };
    }
    case "processWebhookWorkflow": {
      if (typeof payload.webhookEventId !== "string") return undefined;
      return {
        ...base,
        eventType: "processWebhookWorkflow",
        payload: {
          webhookEventId: payload.webhookEventId,
          ...taskQueueField,
        },
      };
    }
    case "deactivateIntegrationWorkflow": {
      if (typeof payload.integrationId !== "string") return undefined;
      const accountId = readOptionalString(payload, "accountId");
      const provider = readOptionalString(payload, "provider");
      const deactivatedAt = readOptionalString(payload, "deactivatedAt");
      return {
        ...base,
        eventType: "deactivateIntegrationWorkflow",
        payload: {
          integrationId: payload.integrationId,
          ...(accountId !== undefined ? { accountId } : {}),
          ...(provider !== undefined ? { provider } : {}),
          ...(deactivatedAt !== undefined ? { deactivatedAt } : {}),
          ...taskQueueField,
        },
      };
    }
    case "orderStatusChanged": {
      const previousStatus =
        typeof payload.previousStatus === "string"
          ? ORDER_STATUS_MAP[payload.previousStatus]
          : undefined;
      const newStatus =
        typeof payload.newStatus === "string"
          ? ORDER_STATUS_MAP[payload.newStatus]
          : undefined;
      const origin =
        typeof payload.origin === "string"
          ? ORDER_STATUS_ORIGIN_MAP[payload.origin]
          : undefined;
      if (
        typeof payload.orderId !== "string" ||
        !previousStatus ||
        !newStatus ||
        !origin
      ) {
        return undefined;
      }
      const accountId = readOptionalString(payload, "accountId");
      const integrationId = readOptionalString(payload, "integrationId");
      const correlationId =
        payload.correlationId === null
          ? null
          : readOptionalString(payload, "correlationId");
      return {
        ...base,
        eventType: "orderStatusChanged",
        payload: {
          orderId: payload.orderId,
          ...(accountId !== undefined ? { accountId } : {}),
          ...(integrationId !== undefined ? { integrationId } : {}),
          previousStatus,
          newStatus,
          origin,
          ...(correlationId !== undefined ? { correlationId } : {}),
          ...taskQueueField,
        },
      };
    }
    case "syncOrdersWorkflow": {
      if (
        typeof payload.integrationId !== "string" ||
        typeof payload.syncRunId !== "string"
      ) {
        return undefined;
      }
      const sinceIso = readOptionalString(payload, "sinceIso");
      return {
        ...base,
        eventType: "syncOrdersWorkflow",
        payload: {
          integrationId: payload.integrationId,
          syncRunId: payload.syncRunId,
          ...(sinceIso !== undefined ? { sinceIso } : {}),
          ...taskQueueField,
        },
      };
    }
    case "syncInventoryWorkflow": {
      if (
        typeof payload.integrationId !== "string" ||
        typeof payload.listingId !== "string" ||
        typeof payload.requestedRevision !== "number"
      ) {
        return undefined;
      }
      const variantId = readOptionalString(payload, "variantId");
      return {
        ...base,
        eventType: "syncInventoryWorkflow",
        payload: {
          integrationId: payload.integrationId,
          listingId: payload.listingId,
          ...(variantId !== undefined ? { variantId } : {}),
          requestedRevision: payload.requestedRevision,
          ...taskQueueField,
        },
      };
    }
    case "importOffersWorkflow": {
      if (
        typeof payload.integrationId !== "string" ||
        typeof payload.importRunId !== "string"
      ) {
        return undefined;
      }
      const skuMappingPolicy =
        typeof payload.skuMappingPolicy === "string"
          ? SKU_MAPPING_POLICY_MAP[payload.skuMappingPolicy]
          : undefined;
      return {
        ...base,
        eventType: "importOffersWorkflow",
        payload: {
          integrationId: payload.integrationId,
          importRunId: payload.importRunId,
          ...(typeof payload.importInitialStock === "boolean"
            ? { importInitialStock: payload.importInitialStock }
            : {}),
          ...(skuMappingPolicy !== undefined ? { skuMappingPolicy } : {}),
          ...taskQueueField,
        },
      };
    }
    case "syncMarketplaceOffersWorkflow": {
      if (typeof payload.integrationId !== "string") return undefined;
      const syncRunId = readOptionalString(payload, "syncRunId");
      return {
        ...base,
        eventType: "syncMarketplaceOffersWorkflow",
        payload: {
          integrationId: payload.integrationId,
          ...(syncRunId !== undefined ? { syncRunId } : {}),
          ...(typeof payload.ensureSchedule === "boolean"
            ? { ensureSchedule: payload.ensureSchedule }
            : {}),
          ...taskQueueField,
        },
      };
    }
  }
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

    const workflowType = resolveWorkflowForOutboxEvent(event.eventType);

    if (!workflowType) {
      throw new Error(
        `Unknown outbox eventType '${String(event.eventType)}': no registered Temporal workflow.`,
      );
    }

    const taskQueue = event.payload.taskQueue ?? defaultTaskQueue;

    try {
      const startPromise =
        event.eventType === "syncInventoryWorkflow"
          ? temporalClient.workflow.signalWithStart("syncInventoryWorkflow", {
              workflowId: `sync-inventory:${event.payload.integrationId}:${event.payload.listingId}`,
              taskQueue,
              args: [
                {
                  integrationId: event.payload.integrationId,
                  listingId: event.payload.listingId,
                  variantId: event.payload.variantId,
                  requestedRevision: event.payload.requestedRevision,
                },
              ],
              signal: "notifyRevision",
              signalArgs: [event.payload.requestedRevision],
            })
          : temporalClient.workflow.start(workflowType, {
              workflowId,
              taskQueue,
              args:
                event.eventType === "fulfillOrderWorkflow"
                  ? [...event.payload.args]
                  : [event.payload],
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
