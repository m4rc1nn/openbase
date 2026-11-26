import dotenv from "dotenv";
import pino from "pino";
import { Client, Connection } from "@temporalio/client";
import { createDb } from "@openbase/database";
import { loadEnv } from "./config/env";
import {
  createDrizzleOutboxStore,
  createTemporalDispatchHandler,
  OutboxDispatcher,
} from "./dispatcher";

export async function startDispatcher(): Promise<void> {
  dotenv.config();
  const env = loadEnv();
  const logger = pino({ level: env.LOG_LEVEL, name: "outbox-dispatcher" });

  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to run outbox-dispatcher.");
  }

  const db = createDb(env.DATABASE_URL);
  const connection = await Connection.connect({
    address: env.TEMPORAL_ADDRESS,
  });
  const temporalClient = new Client({
    connection,
    namespace: env.TEMPORAL_NAMESPACE,
  });

  const dispatcher = new OutboxDispatcher({
    store: createDrizzleOutboxStore(db),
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

  let running = true;
  let timer: NodeJS.Timeout | undefined;
  let activeTick: Promise<void> | undefined;

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down outbox dispatcher gracefully...");
    running = false;
    if (timer) {
      clearTimeout(timer);
    }
    if (activeTick) {
      await activeTick;
    }
    await connection.close();
    await db.close();
    logger.info("Outbox dispatcher shut down cleanly.");
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  const tick = async () => {
    if (!running) return;
    try {
      await dispatcher.runOnce();
    } catch (err: unknown) {
      logger.error({ err }, "Outbox dispatcher tick error");
    } finally {
      if (running) {
        timer = setTimeout(() => {
          activeTick = tick();
        }, env.OUTBOX_POLL_INTERVAL_MS);
      }
    }
  };

  logger.info(
    { workerId: env.WORKER_ID, taskQueue: env.TEMPORAL_TASK_QUEUE },
    "Outbox dispatcher started",
  );
  activeTick = tick();
  await activeTick;
}

if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  startDispatcher().catch((err: unknown) => {
    const logger = pino({ name: "outbox-dispatcher" });
    logger.fatal({ err }, "Outbox dispatcher fatal error");
    process.exit(1);
  });
}
