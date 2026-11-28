import { createHash } from "node:crypto";
import {
  and,
  desc,
  eq,
  importRuns,
  inArray,
  integrations,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  ImportRunStatus,
  OUTBOX_WORKFLOW_MAP,
  SkuMappingPolicy,
  type ImportRun,
  type ListImportRunsResponse,
  type StartImportOffersRequest,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../lib/inventory/errors";

export interface ImportRunsService {
  startImportOffers(
    auth: AuthContext,
    integrationId: string,
    input: StartImportOffersRequest,
    idempotencyKey?: string,
  ): Promise<ImportRun>;
  listImportRuns(
    auth: AuthContext,
    integrationId: string,
  ): Promise<ListImportRunsResponse>;
  getImportRun(
    auth: AuthContext,
    integrationId: string,
    runId: string,
  ): Promise<ImportRun>;
}

function toImportRunStatus(status: string): ImportRunStatus {
  switch (status) {
    case "RUNNING":
      return ImportRunStatus.RUNNING;
    case "COMPLETED":
      return ImportRunStatus.COMPLETED;
    case "PARTIALLY_COMPLETED":
      return ImportRunStatus.PARTIALLY_COMPLETED;
    case "FAILED":
      return ImportRunStatus.FAILED;
    default:
      return ImportRunStatus.PENDING;
  }
}

function toSkuPolicy(policy: string): SkuMappingPolicy {
  return policy === SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU
    ? SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU
    : SkuMappingPolicy.GENERATE_INTERNAL;
}

function toImportRunDto(row: typeof importRuns.$inferSelect): ImportRun {
  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    importInitialStock: row.importInitialStock,
    skuMappingPolicy: toSkuPolicy(row.skuMappingPolicy),
    status: toImportRunStatus(row.status),
    totalOffers: row.totalOffers,
    processedOffers: row.processedOffers,
    createdProducts: row.createdProducts,
    createdVariants: row.createdVariants,
    linkedListings: row.linkedListings,
    skippedOffers: row.skippedOffers,
    failedOffers: row.failedOffers,
    conflictCount: row.conflictCount,
    lastProcessedOffset: row.lastProcessedOffset,
    conflicts: row.conflicts,
    errorSummary: row.errorSummary,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function hashImportRequest(params: {
  accountId: string;
  integrationId: string;
  importInitialStock: boolean;
  skuMappingPolicy: SkuMappingPolicy;
}): string {
  return createHash("sha256").update(JSON.stringify(params)).digest("hex");
}

export function createDrizzleImportRunsService(
  db: DbClient,
): ImportRunsService {
  return {
    async startImportOffers(
      auth: AuthContext,
      integrationId: string,
      input: StartImportOffersRequest,
      idempotencyKey?: string,
    ): Promise<ImportRun> {
      const importInitialStock = input.importInitialStock ?? true;
      const skuMappingPolicy =
        input.skuMappingPolicy ?? SkuMappingPolicy.GENERATE_INTERNAL;
      const requestHash = idempotencyKey
        ? hashImportRequest({
            accountId: auth.accountId,
            integrationId,
            importInitialStock,
            skuMappingPolicy,
          })
        : null;

      try {
        return await db.transaction(async (tx) => {
          // Check Idempotency-Key BEFORE active-run 409 so legitimate retries replay cleanly
          if (idempotencyKey) {
            const [existingByKey] = await tx
              .select()
              .from(importRuns)
              .where(
                and(
                  eq(importRuns.accountId, auth.accountId),
                  eq(importRuns.idempotencyKey, idempotencyKey),
                ),
              )
              .limit(1);

            if (existingByKey) {
              if (existingByKey.requestHash !== requestHash) {
                throw new UnprocessableEntityError(
                  "Idempotency-Key was already used with a different import payload.",
                );
              }
              return toImportRunDto(existingByKey);
            }
          }

          const [integration] = await tx
            .select()
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, auth.accountId),
                eq(integrations.id, integrationId),
              ),
            )
            .limit(1);

          if (!integration) {
            throw new NotFoundError(
              `Integration '${integrationId}' not found.`,
            );
          }

          if (
            integration.type !== "MARKETPLACE" ||
            integration.status !== "ACTIVE"
          ) {
            throw new UnprocessableEntityError(
              "Offer import requires an ACTIVE MARKETPLACE integration.",
            );
          }

          const [activeRun] = await tx
            .select()
            .from(importRuns)
            .where(
              and(
                eq(importRuns.accountId, auth.accountId),
                eq(importRuns.integrationId, integrationId),
                inArray(importRuns.status, ["PENDING", "RUNNING"]),
              ),
            )
            .limit(1);

          if (activeRun) {
            throw new ConflictError(
              `An import run (${activeRun.id}) is already active for this integration.`,
            );
          }

          const [createdRun] = await tx
            .insert(importRuns)
            .values({
              accountId: auth.accountId,
              integrationId,
              importInitialStock,
              skuMappingPolicy,
              status: "PENDING",
              idempotencyKey: idempotencyKey ?? null,
              requestHash,
            })
            .returning();

          if (!createdRun) {
            throw new Error("Failed to create import run.");
          }

          await tx.insert(outboxEvents).values({
            accountId: auth.accountId,
            eventType: OUTBOX_WORKFLOW_MAP.importOffersWorkflow,
            aggregateType: "import_run",
            aggregateId: createdRun.id,
            deduplicationKey: `import-offers:${createdRun.id}`,
            payload: {
              integrationId,
              importRunId: createdRun.id,
            },
          });

          return toImportRunDto(createdRun);
        });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            "An import run is already active for this integration.",
          );
        }
        throw err;
      }
    },

    async listImportRuns(
      auth: AuthContext,
      integrationId: string,
    ): Promise<ListImportRunsResponse> {
      const rows = await db
        .select()
        .from(importRuns)
        .where(
          and(
            eq(importRuns.accountId, auth.accountId),
            eq(importRuns.integrationId, integrationId),
          ),
        )
        .orderBy(desc(importRuns.createdAt))
        .limit(20);

      return {
        data: rows.map(toImportRunDto),
      };
    },

    async getImportRun(
      auth: AuthContext,
      integrationId: string,
      runId: string,
    ): Promise<ImportRun> {
      const [row] = await db
        .select()
        .from(importRuns)
        .where(
          and(
            eq(importRuns.accountId, auth.accountId),
            eq(importRuns.integrationId, integrationId),
            eq(importRuns.id, runId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundError(`Import run '${runId}' not found.`);
      }

      return toImportRunDto(row);
    },
  };
}
