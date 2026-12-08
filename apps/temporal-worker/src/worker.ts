import dotenv from "dotenv";
import pino from "pino";
import { Worker, NativeConnection } from "@temporalio/worker";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./config/env";
import * as activities from "./activities/index";
import { closeActivityContext, getActivityContext } from "./activities/context";
import { backfillMissingOrderStatusHistory } from "./activities/orders";
import {
  reconcileMarketplaceSyncSchedules,
  registerTrackingSyncSchedule,
} from "./scheduler";

export async function createWorker(): Promise<Worker> {
  const env = loadEnv();

  const connection = await NativeConnection.connect({
    address: env.TEMPORAL_ADDRESS,
  });

  const workflowsPath = fileURLToPath(
    new URL("./workflows/index.js", import.meta.url),
  );

  return Worker.create({
    connection,
    namespace: env.TEMPORAL_NAMESPACE,
    taskQueue: env.TEMPORAL_TASK_QUEUE,
    workflowsPath,
    activities,
  });
}

export async function runWorker(): Promise<void> {
  dotenv.config();
  const env = loadEnv();
  const logger = pino({ level: env.LOG_LEVEL, name: "temporal-worker" });

  const worker = await createWorker();

  const shutdown = (signal: string) => {
    logger.info({ signal }, "Shutting down Temporal worker gracefully...");
    worker.shutdown();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    const context = getActivityContext();
    if (context.db) {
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
    }

    logger.info(
      { taskQueue: env.TEMPORAL_TASK_QUEUE, namespace: env.TEMPORAL_NAMESPACE },
      "Temporal worker started",
    );
    await worker.run();
  } finally {
    await closeActivityContext();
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
