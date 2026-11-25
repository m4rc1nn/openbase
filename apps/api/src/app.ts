import Fastify, { type FastifyInstance } from "fastify";
import { type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import fastifySensible from "@fastify/sensible";
import type { DbClient } from "@openbase/database";
import { loadEnv, type Env } from "./config/env";
import { errorHandlerPlugin } from "./plugins/errors";
import { healthPlugin } from "./plugins/health";
import { rawBodyPlugin } from "./plugins/raw-body";
import { authPlugin, type AuthPluginOptions } from "./plugins/auth";

export interface BuildAppOptions {
  env?: Env;
  db?: DbClient;
  checkTemporal?: () => Promise<boolean>;
  auth?: Omit<AuthPluginOptions, "env" | "getDb">;
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const env = options.env || loadEnv();

  const app = Fastify({
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.LOG_LEVEL,
          },
  }).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(fastifySensible);
  await app.register(rawBodyPlugin);
  await app.register(errorHandlerPlugin);
  await app.register(authPlugin, {
    env,
    getDb: () => options.db,
    ...options.auth,
  });
  await app.register(healthPlugin, {
    getDb: () => options.db,
    checkTemporal: options.checkTemporal,
  });

  return app;
}
