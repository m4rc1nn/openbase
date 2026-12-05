import net from "node:net";
import dotenv from "dotenv";
import closeWithGrace from "close-with-grace";
import { createDb, type DbClient } from "@openbase/database";
import { loadEnv } from "./config/env";
import { buildApp } from "./app";
import { createTemporalWorkflowInspector } from "./lib/temporal-status";
import { createDrizzleSetupService } from "./services/setup.service";

function checkTcpConnectivity(
  address: string,
  timeoutMs = 1500,
): Promise<boolean> {
  const lastColon = address.lastIndexOf(":");
  const host =
    lastColon > 0
      ? address.slice(0, lastColon).replace(/^\[|\]$/g, "")
      : address;
  const port =
    lastColon > 0 ? Number.parseInt(address.slice(lastColon + 1), 10) : 7233;

  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const settle = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

export async function startServer(): Promise<void> {
  dotenv.config();
  const env = loadEnv();

  let db: DbClient | undefined;
  if (env.DATABASE_URL) {
    db = createDb(env.DATABASE_URL);
  }

  const temporalInspector = createTemporalWorkflowInspector({
    address: env.TEMPORAL_ADDRESS,
    namespace: env.TEMPORAL_NAMESPACE,
  });

  const app = await buildApp({
    env,
    db,
    checkTemporal: () => checkTcpConnectivity(env.TEMPORAL_ADDRESS),
    temporalInspector,
  });

  closeWithGrace({ delay: 5000 }, async ({ signal, err }) => {
    if (err) {
      app.log.error({ err }, "Error triggering shutdown");
    }
    app.log.info({ signal }, "Gracefully closing Fastify API server...");
    await app.close();
    await temporalInspector.close();
    if (db) {
      await db.close();
    }
  });

  try {
    await app.listen({
      port: env.PORT,
      host: env.HOST,
    });
    app.log.info(
      `OpenBase API server listening on http://${env.HOST}:${env.PORT}`,
    );

    if (db) {
      try {
        const setupService = createDrizzleSetupService(db, {
          sessionIdleTtlMs: env.SESSION_IDLE_TTL_MS,
          sessionAbsoluteTtlMs: env.SESSION_ABSOLUTE_TTL_MS,
        });
        const status = await setupService.getStatus();
        if (!status.initialized) {
          app.log.warn(
            "OpenBase initial administrator setup is pending. Open /setup in the web console (or run 'pnpm run admin:bootstrap') to create the admin account.",
          );
        }
      } catch (setupCheckErr) {
        app.log.warn(
          { err: setupCheckErr },
          "Unable to determine initial setup status at startup (database migrations may still be pending).",
        );
      }
    }
  } catch (err) {
    app.log.fatal({ err }, "Failed to start OpenBase API server");
    await temporalInspector.close();
    if (db) {
      await db.close();
    }
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
  startServer().catch((err: unknown) => {
    console.error("Fatal startup error:", err);
    process.exit(1);
  });
}
