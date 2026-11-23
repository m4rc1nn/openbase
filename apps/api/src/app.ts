import Fastify, { type FastifyInstance } from "fastify";
import { type TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import fastifySensible from "@fastify/sensible";
import type { DbClient } from "@openbase/database";
import { loadEnv, type Env } from "./config/env";
import { errorHandlerPlugin } from "./plugins/errors";
import { healthPlugin } from "./plugins/health";

export interface BuildAppOptions {
  env?: Env;
  db?: DbClient;
  checkTemporal?: () => Promise<boolean>;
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
  await app.register(errorHandlerPlugin);
  await app.register(healthPlugin, {
    getDb: () => options.db,
    checkTemporal: options.checkTemporal,
  });

  return app;
}
