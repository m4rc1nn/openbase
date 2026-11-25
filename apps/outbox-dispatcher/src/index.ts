import { Client, Connection } from "@temporalio/client";
import { createDb } from "@openbase/database";
import { loadEnv } from "./config/env";
import {
  createDrizzleOutboxStore,
  createTemporalDispatchHandler,
  OutboxDispatcher,
} from "./dispatcher";

export async function startDispatcher(): Promise<void> {
  const env = loadEnv();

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

  const shutdown = () => {
    running = false;
    if (timer) {
      clearTimeout(timer);
    }
    void connection.close();
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  const tick = async () => {
    if (!running) return;
    try {
      await dispatcher.runOnce();
    } catch (err: unknown) {
      console.error("Outbox dispatcher tick error:", err);
    } finally {
      if (running) {
        timer = setTimeout(() => {
          void tick();
        }, env.OUTBOX_POLL_INTERVAL_MS);
      }
    }
  };

  await tick();
}

if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  startDispatcher().catch((err: unknown) => {
    console.error("Outbox dispatcher fatal error:", err);
    process.exit(1);
  });
}
