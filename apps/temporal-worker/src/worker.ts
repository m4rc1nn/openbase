import { Worker, NativeConnection } from "@temporalio/worker";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./config/env.js";
import * as activities from "./activities/index.js";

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
  const worker = await createWorker();

  const shutdown = () => {
    worker.shutdown();
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await worker.run();
}

if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  runWorker().catch((err: unknown) => {
    console.error("Temporal worker fatal error:", err);
    process.exit(1);
  });
}
