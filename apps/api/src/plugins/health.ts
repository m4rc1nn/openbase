import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "@openbase/database";
import type { DbClient } from "@openbase/database";

export interface HealthPluginOptions {
  getDb?: () => DbClient | undefined;
  checkTemporal?: () => Promise<boolean>;
}

export const healthPlugin = fp<HealthPluginOptions>(
  async function (fastify: FastifyInstance, options: HealthPluginOptions) {
    fastify.get(
      "/health/live",
      async (_request: FastifyRequest, _reply: FastifyReply) => {
        return {
          status: "ok",
          timestamp: new Date().toISOString(),
        };
      },
    );

    fastify.get(
      "/health/ready",
      async (_request: FastifyRequest, reply: FastifyReply) => {
        const timestamp = new Date().toISOString();
        const checks: {
          database: {
            status: "ok" | "error" | "unconfigured";
            latencyMs?: number;
            error?: string;
          };
          temporal: {
            status: "ok" | "error" | "unconfigured";
            latencyMs?: number;
            error?: string;
          };
        } = {
          database: { status: "unconfigured" },
          temporal: { status: "unconfigured" },
        };

        let isDatabaseHealthy = true;

        const db = options.getDb ? options.getDb() : undefined;
        if (db) {
          const dbStart = Date.now();
          try {
            await db.execute(sql`SELECT 1`);
            checks.database = {
              status: "ok",
              latencyMs: Date.now() - dbStart,
            };
          } catch (err) {
            isDatabaseHealthy = false;
            checks.database = {
              status: "error",
              latencyMs: Date.now() - dbStart,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }

        if (options.checkTemporal) {
          const tempStart = Date.now();
          try {
            const isTemporalOk = await options.checkTemporal();
            checks.temporal = {
              status: isTemporalOk ? "ok" : "error",
              latencyMs: Date.now() - tempStart,
            };
          } catch (err) {
            checks.temporal = {
              status: "error",
              latencyMs: Date.now() - tempStart,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }

        if (!isDatabaseHealthy) {
          return reply.code(503).send({
            status: "unavailable",
            checks,
            timestamp,
          });
        }

        const overallStatus =
          checks.temporal.status === "error" ? "degraded" : "ready";

        return reply.code(200).send({
          status: overallStatus,
          checks,
          timestamp,
        });
      },
    );
  },
  {
    name: "health-plugin",
  },
);
