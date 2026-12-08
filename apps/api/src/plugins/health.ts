import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  HealthCheckDetail,
  HealthLiveResponse,
  HealthReadyResponse,
} from "@openbase/contracts";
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
      { config: { rateLimit: false } },
      async (
        _request: FastifyRequest,
        _reply: FastifyReply,
      ): Promise<HealthLiveResponse> => {
        return {
          status: "ok",
          timestamp: new Date().toISOString(),
        };
      },
    );

    fastify.get(
      "/health/ready",
      { config: { rateLimit: false } },
      async (_request: FastifyRequest, reply: FastifyReply) => {
        const timestamp = new Date().toISOString();
        const checks: {
          database: HealthCheckDetail;
          temporal: HealthCheckDetail;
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
            fastify.log.warn({ err }, "Database readiness check failed");
            checks.database = {
              status: "error",
              latencyMs: Date.now() - dbStart,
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
            fastify.log.warn({ err }, "Temporal readiness check failed");
            checks.temporal = {
              status: "error",
              latencyMs: Date.now() - tempStart,
            };
          }
        }

        if (!isDatabaseHealthy) {
          const unavailable: HealthReadyResponse = {
            status: "unavailable",
            checks,
            timestamp,
          };
          return reply.code(503).send(unavailable);
        }

        const overallStatus =
          checks.temporal.status === "error" ? "degraded" : "ready";

        const ready: HealthReadyResponse = {
          status: overallStatus,
          checks,
          timestamp,
        };
        return reply.code(200).send(ready);
      },
    );
  },
  {
    name: "health-plugin",
  },
);
