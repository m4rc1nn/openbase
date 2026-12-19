import dotenv from "dotenv";
import pino from "pino";
import { Worker, NativeConnection } from "@temporalio/worker";
import { sql } from "@openbase/database";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./config/env";
import * as activities from "./activities/index";
import { closeActivityContext, getActivityContext } from "./activities/context";
import { backfillMissingOrderStatusHistory } from "./activities/orders";
import {
  reconcileMarketplaceSyncSchedules,
  registerTrackingSyncSchedule,
} from "./scheduler";
import {
  createDrizzleOutboxStore,
  createTemporalDispatchHandler,
  OutboxDispatcher,
} from "./outbox/dispatcher";

export async function createWorker(): Promise<{
  worker: Worker;
  connection: NativeConnection;
}> {
  const env = loadEnv();

  const connection = await NativeConnection.connect({
    address: env.TEMPORAL_ADDRESS,
  });

  const workflowsPath = fileURLToPath(
    new URL("./workflows/index.js", import.meta.url),
  );

  const worker = await Worker.create({
    connection,
    namespace: env.TEMPORAL_NAMESPACE,
    taskQueue: env.TEMPORAL_TASK_QUEUE,
    workflowsPath,
    activities,
  });

  return { worker, connection };
}

export async function runWorker(): Promise<void> {
  dotenv.config();
  const env = loadEnv();
  const logger = pino({ level: env.LOG_LEVEL, name: "temporal-worker" });

  const { worker, connection } = await createWorker();

  let outboxRunning = true;
  let outboxTimer: NodeJS.Timeout | undefined;
  let activeOutboxTick: Promise<void> | undefined;

  const shutdown = (signal: string) => {
    logger.info({ signal }, "Shutting down Temporal worker gracefully...");
    outboxRunning = false;
    if (outboxTimer) {
      clearTimeout(outboxTimer);
    }
    worker.shutdown();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    const context = getActivityContext();
    if (context.db) {
      try {
        const lockRows = await context.db.execute(
          sql`SELECT pg_try_advisory_lock(88421001) AS acquired`,
        );
        const acquired =
          Array.isArray(lockRows) &&
          typeof lockRows[0] === "object" &&
          lockRows[0] !== null &&
          "acquired" in lockRows[0] &&
          Boolean(lockRows[0].acquired);
        if (acquired) {
          try {
            const backfilledHistory = await backfillMissingOrderStatusHistory(
              context.db,
            );
            if (backfilledHistory > 0) {
              logger.info(
                { backfilledHistory },
                "Backfilled baseline order status history",
              );
            }
          } finally {
            await context.db
              .execute(sql`SELECT pg_advisory_unlock(88421001)`)
              .catch(() => undefined);
          }
        }
      } catch (historyErr) {
        logger.warn(
          { err: historyErr },
          "Failed to backfill baseline order status history at startup",
        );
      }
    }
    if (context.db && context.getTemporalClient) {
      try {
        const temporalClient = await context.getTemporalClient();
        const reconciled = await reconcileMarketplaceSyncSchedules({
          client: temporalClient,
          db: context.db,
          intervalMinutes: env.ORDER_SYNC_INTERVAL_MINUTES,
          taskQueue: env.TEMPORAL_TASK_QUEUE,
        });
        logger.info(
          {
            reconciled,
            intervalMinutes: env.ORDER_SYNC_INTERVAL_MINUTES,
          },
          "Reconciled marketplace order sync schedules",
        );
        const trackingSchedule = await registerTrackingSyncSchedule({
          client: temporalClient,
          intervalMinutes: env.TRACKING_SYNC_INTERVAL_MINUTES,
          taskQueue: env.TEMPORAL_TASK_QUEUE,
        });
        logger.info(
          {
            intervalMinutes: env.TRACKING_SYNC_INTERVAL_MINUTES,
          },
          "Registered shipment tracking sync schedule",
        );
        try {
          await trackingSchedule.trigger();
          logger.info("Triggered initial shipment tracking sync");
        } catch (triggerErr) {
          logger.warn(
            { err: triggerErr },
            "Could not trigger initial shipment tracking sync at startup",
          );
        }
      } catch (reconcileErr) {
        logger.warn(
          { err: reconcileErr },
          "Failed to reconcile marketplace order sync schedules at startup",
        );
      }

      try {
        const temporalClient = await context.getTemporalClient();
        const outboxDispatcher = new OutboxDispatcher({
          store: createDrizzleOutboxStore(context.db),
          dispatchEvent: createTemporalDispatchHandler(
            temporalClient,
            env.TEMPORAL_TASK_QUEUE,
          ),
          config: {
            workerId: env.WORKER_ID,
            batchSize: env.OUTBOX_BATCH_SIZE,
            concurrency: env.OUTBOX_CONCURRENCY,
            leaseDurationMs: env.OUTBOX_LEASE_DURATION_MS,
            dispatchTimeoutMs: env.OUTBOX_DISPATCH_TIMEOUT_MS,
            backoffBaseMs: env.OUTBOX_BACKOFF_BASE_MS,
            backoffMaxMs: env.OUTBOX_BACKOFF_MAX_MS,
            taskQueue: env.TEMPORAL_TASK_QUEUE,
          },
        });
        const tickOutbox = async (): Promise<void> => {
          if (!outboxRunning) return;
          try {
            await outboxDispatcher.runOnce();
          } catch (err: unknown) {
            logger.error({ err }, "Outbox dispatcher tick error");
          } finally {
            if (outboxRunning) {
              outboxTimer = setTimeout(() => {
                activeOutboxTick = tickOutbox();
              }, env.OUTBOX_POLL_INTERVAL_MS);
            }
          }
        };
        activeOutboxTick = tickOutbox();
        logger.info(
          {
            workerId: env.WORKER_ID,
            pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
          },
          "Started integrated outbox dispatcher loop",
        );
      } catch (outboxErr) {
        logger.warn(
          { err: outboxErr },
          "Failed to start integrated outbox dispatcher loop",
        );
      }
    }

    logger.info(
      { taskQueue: env.TEMPORAL_TASK_QUEUE, namespace: env.TEMPORAL_NAMESPACE },
      "Temporal worker started",
    );
    await worker.run();
  } finally {
    outboxRunning = false;
    if (outboxTimer) {
      clearTimeout(outboxTimer);
    }
    if (activeOutboxTick) {
      await activeOutboxTick;
    }
    await closeActivityContext();
    await connection.close().catch(() => undefined);
    logger.info("Temporal worker shut down cleanly.");
  }
}

if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  runWorker().catch((err: unknown) => {
    const logger = pino({ name: "temporal-worker" });
    logger.fatal({ err }, "Temporal worker fatal error");
    process.exit(1);
  });
}
