import dotenv from "dotenv";
import closeWithGrace from "close-with-grace";
import { createDb, type DbClient } from "@openbase/database";
import { loadEnv } from "./config/env";
import { buildApp } from "./app";

export async function startServer(): Promise<void> {
  dotenv.config();
  const env = loadEnv();

  let db: DbClient | undefined;
  if (env.DATABASE_URL) {
    db = createDb(env.DATABASE_URL);
  }

  const app = await buildApp({
    env,
    db,
  });

  closeWithGrace({ delay: 5000 }, async ({ signal, err }) => {
    if (err) {
      app.log.error({ err }, "Error triggering shutdown");
    }
    app.log.info({ signal }, "Gracefully closing Fastify API server...");
    await app.close();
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
  } catch (err) {
    app.log.fatal({ err }, "Failed to start OpenBase API server");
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
