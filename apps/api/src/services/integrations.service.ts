import { ne, and, desc, eq, isNull } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  getExpectedIntegrationTypeForProvider,
  type AllegroOAuthConfigResponse,
  type AllegroOAuthExchangeRequest,
  type AllegroOAuthExchangeResponse,
  type AllegroOAuthStartRequest,
  type AllegroOAuthStartResponse,
  type CreateIntegrationRequest,
  type Integration,
  type IntegrationSummary,
  type ListOrderSyncRunsResponse,
  type SyncIntegrationResponse,
  type SyncIntegrationStatusResponse,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { getCourierBindingMode } from "@openbase/integrations-core";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";
import { assertSafeIntegrationBaseUrl } from "./integrations/url-safety";
import {
  assertValidProviderCredentials,
  cascadeDeactivateDependentCouriersInTx,
  INTEGRATION_STATUS_MAP,
  INTEGRATION_TYPE_MAP,
  isActiveBoundCourierUniqueViolation,
  resolveAndValidateParentBinding,
  toIntegrationDto,
} from "./integrations/parent-binding";
import {
  enqueueInitialMarketplaceSyncsInTx,
  getOrderSyncStatusOperation,
  listOrderSyncRunsOperation,
  triggerOrderSyncOperation,
} from "./integrations/sync-runs";
import {
  buildAllegroConfigMeta,
  exchangeAllegroOAuthOperation,
  getAllegroOAuthConfigOperation,
  startAllegroOAuthOperation,
} from "./integrations/allegro-oauth";

export { assertSafeIntegrationBaseUrl };

export interface IntegrationsOAuthOptions {
  readonly allegroClientId?: string;
  readonly allegroClientSecret?: string;
  readonly allegroRedirectUri?: string;
  readonly stateSecret?: string;
  readonly fetcher?: typeof fetch;
  readonly temporalInspector?: TemporalWorkflowInspector;
}

export interface IntegrationsService {
  listIntegrations(auth: AuthContext): Promise<Integration[]>;
  listIntegrationSummaries(auth: AuthContext): Promise<IntegrationSummary[]>;
  getIntegration(auth: AuthContext, id: string): Promise<Integration>;
  createIntegration(
    auth: AuthContext,
    input: CreateIntegrationRequest,
  ): Promise<Integration>;
  updateIntegration(
    auth: AuthContext,
    id: string,
    input: UpdateIntegrationRequest,
  ): Promise<Integration>;
  deactivateIntegration(auth: AuthContext, id: string): Promise<void>;
  triggerOrderSync(
    auth: AuthContext,
    id: string,
  ): Promise<SyncIntegrationResponse>;
  listOrderSyncRuns(
    auth: AuthContext,
    id: string,
  ): Promise<ListOrderSyncRunsResponse>;
  getOrderSyncStatus(
    auth: AuthContext,
    id: string,
    syncRunId: string,
  ): Promise<SyncIntegrationStatusResponse>;
  getAllegroOAuthConfig(): AllegroOAuthConfigResponse;
  startAllegroOAuth(
    auth: AuthContext,
    input: AllegroOAuthStartRequest,
  ): Promise<AllegroOAuthStartResponse>;
  exchangeAllegroOAuth(
    auth: AuthContext,
    input: AllegroOAuthExchangeRequest,
  ): Promise<AllegroOAuthExchangeResponse>;
}

export function createDrizzleIntegrationsService(
  db: DbClient,
  getVault: () => CredentialVault,
  oauthOptions: IntegrationsOAuthOptions = {},
): IntegrationsService {
  return {
    async listIntegrations(auth: AuthContext): Promise<Integration[]> {
      const rows = await db
        .select({
          id: integrations.id,
          accountId: integrations.accountId,
          parentIntegrationId: integrations.parentIntegrationId,
          name: integrations.name,
          type: integrations.type,
          provider: integrations.provider,
          status: integrations.status,
          config: integrations.config,
          lastSyncAt: integrations.lastSyncAt,
          createdAt: integrations.createdAt,
          updatedAt: integrations.updatedAt,
        })
        .from(integrations)
        .where(
          and(
            eq(integrations.accountId, auth.accountId),
            ne(integrations.provider, "MANUAL"),
          ),
        )
        .orderBy(desc(integrations.createdAt));

      return rows.map(toIntegrationDto);
    },

    async listIntegrationSummaries(
      auth: AuthContext,
    ): Promise<IntegrationSummary[]> {
      const rows = await db
        .select({
          id: integrations.id,
          parentIntegrationId: integrations.parentIntegrationId,
          name: integrations.name,
          type: integrations.type,
          provider: integrations.provider,
          status: integrations.status,
          lastSyncAt: integrations.lastSyncAt,
        })
        .from(integrations)
        .where(eq(integrations.accountId, auth.accountId))
        .orderBy(desc(integrations.createdAt));

      return rows.map((row) => {
        const type =
          INTEGRATION_TYPE_MAP[row.type] ?? IntegrationType.MARKETPLACE;
        return {
          id: row.id,
          name: row.name,
          type,
          provider: row.provider,
          status:
            INTEGRATION_STATUS_MAP[row.status] ?? IntegrationStatus.ACTIVE,
          parentIntegrationId: row.parentIntegrationId ?? null,
          bindingMode: getCourierBindingMode(type, row.provider),
          lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
        };
      });
    },

    async getIntegration(auth: AuthContext, id: string): Promise<Integration> {
      const [row] = await db
        .select({
          id: integrations.id,
          accountId: integrations.accountId,
          parentIntegrationId: integrations.parentIntegrationId,
          name: integrations.name,
          type: integrations.type,
          provider: integrations.provider,
          status: integrations.status,
          config: integrations.config,
          lastSyncAt: integrations.lastSyncAt,
          createdAt: integrations.createdAt,
          updatedAt: integrations.updatedAt,
        })
        .from(integrations)
        .where(
          and(
            eq(integrations.id, id),
            ne(integrations.provider, "MANUAL"),
            eq(integrations.accountId, auth.accountId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundError(`Integration '${id}' was not found.`);
      }

      return toIntegrationDto(row);
    },

    async createIntegration(
      auth: AuthContext,
      input: CreateIntegrationRequest,
    ): Promise<Integration> {
      const normalizedProvider = input.provider.trim().toUpperCase();
      if (normalizedProvider === "MANUAL")
        throw new UnprocessableEntityError("Reserved provider");
      const expectedType =
        getExpectedIntegrationTypeForProvider(normalizedProvider);
      if (expectedType && input.type !== expectedType) {
        throw new UnprocessableEntityError(
          `Provider '${normalizedProvider}' requires integration type '${expectedType}'.`,
        );
      }
      assertValidProviderCredentials(normalizedProvider, input.credentials);

      const vault = getVault();
      const encrypted = vault.encrypt(input.credentials);
      const initialConfig =
        normalizedProvider === CoreIntegrationProvider.ALLEGRO
          ? buildAllegroConfigMeta(input.credentials, input.config ?? {})
          : (input.config ?? {});

      const created = await db.transaction(async (tx) => {
        const { parentIntegrationId, syncedConfig } =
          await resolveAndValidateParentBinding({
            tx,
            accountId: auth.accountId,
            type: input.type,
            provider: normalizedProvider,
            resultingStatus: IntegrationStatus.ACTIVE,
            explicitParentIntegrationId: input.parentIntegrationId,
            config: initialConfig,
            explicitConfig: initialConfig,
            credentials: input.credentials,
          });

        let inserted:
          | {
              id: string;
              accountId: string;
              parentIntegrationId: string | null;
              name: string;
              type: string;
              provider: string;
              status: string;
              config: Record<string, unknown>;
              lastSyncAt: Date | null;
              createdAt: Date;
              updatedAt: Date;
            }
          | undefined;

        try {
          [inserted] = await tx
            .insert(integrations)
            .values({
              accountId: auth.accountId,
              parentIntegrationId,
              name: input.name,
              type: input.type,
              provider: normalizedProvider,
              status: "ACTIVE",
              encryptedCredentials: encrypted,
              config: syncedConfig,
            })
            .returning({
              id: integrations.id,
              accountId: integrations.accountId,
              parentIntegrationId: integrations.parentIntegrationId,
              name: integrations.name,
              type: integrations.type,
              provider: integrations.provider,
              status: integrations.status,
              config: integrations.config,
              lastSyncAt: integrations.lastSyncAt,
              createdAt: integrations.createdAt,
              updatedAt: integrations.updatedAt,
            });
        } catch (err: unknown) {
          if (isActiveBoundCourierUniqueViolation(err)) {
            throw new ConflictError(
              "This marketplace integration already has an active bound courier integration.",
            );
          }
          throw err;
        }

        if (!inserted) {
          throw new Error("Failed to create integration.");
        }

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "INTEGRATION_CREATED",
          resource: "integration",
          resourceId: inserted.id,
          changes: {
            name: inserted.name,
            type: inserted.type,
            provider: inserted.provider,
            parentIntegrationId: inserted.parentIntegrationId,
          },
        });

        if (inserted.type === IntegrationType.MARKETPLACE) {
          await enqueueInitialMarketplaceSyncsInTx(
            tx,
            auth.accountId,
            inserted.id,
          );
        }

        return inserted;
      });

      return toIntegrationDto(created);
    },

    async updateIntegration(
      auth: AuthContext,
      id: string,
      input: UpdateIntegrationRequest,
    ): Promise<Integration> {
      const updated = await db.transaction(async (tx) => {
        if (input.credentials) {
          // Validate credentials format up front; provider is immutable.
        }

        const MAX_UPDATE_RETRIES = 3;
        for (let attempt = 0; attempt < MAX_UPDATE_RETRIES; attempt += 1) {
          const [existing] = await tx
            .select({
              id: integrations.id,
              type: integrations.type,
              provider: integrations.provider,
              status: integrations.status,
              parentIntegrationId: integrations.parentIntegrationId,
              config: integrations.config,
              updatedAt: integrations.updatedAt,
            })
            .from(integrations)
            .where(
              and(
                eq(integrations.id, id),
                ne(integrations.provider, "MANUAL"),
                eq(integrations.accountId, auth.accountId),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new NotFoundError(`Integration '${id}' was not found.`);
          }

          if (attempt === 0 && input.credentials) {
            assertValidProviderCredentials(
              existing.provider,
              input.credentials,
            );
          }

          const encryptedCredentials = input.credentials
            ? getVault().encrypt(input.credentials)
            : undefined;

          const baseMergedConfig =
            input.config !== undefined
              ? {
                  ...(existing.config ?? {}),
                  ...input.config,
                }
              : (existing.config ?? {});

          const resultingStatus = input.status ?? existing.status;
          const { parentIntegrationId, syncedConfig } =
            await resolveAndValidateParentBinding({
              tx,
              accountId: auth.accountId,
              type: existing.type,
              provider: existing.provider,
              resultingStatus,
              explicitParentIntegrationId: input.parentIntegrationId,
              existingParentIntegrationId: existing.parentIntegrationId,
              existingIntegrationId: existing.id,
              config: baseMergedConfig,
              explicitConfig: input.config,
              credentials: input.credentials,
            });

          const parentChanged =
            parentIntegrationId !== (existing.parentIntegrationId ?? null);
          const compatibilityLinkChanged =
            syncedConfig["linkedMarketplaceIntegrationId"] !==
            (existing.config ?? {})["linkedMarketplaceIntegrationId"];

          const mergedConfig =
            input.credentials !== undefined &&
            existing.provider === CoreIntegrationProvider.ALLEGRO
              ? buildAllegroConfigMeta(input.credentials, syncedConfig)
              : input.config !== undefined ||
                  parentChanged ||
                  compatibilityLinkChanged
                ? syncedConfig
                : undefined;

          const now = new Date();
          let row:
            | {
                id: string;
                accountId: string;
                parentIntegrationId: string | null;
                name: string;
                type: string;
                provider: string;
                status: string;
                config: Record<string, unknown>;
                lastSyncAt: Date | null;
                createdAt: Date;
                updatedAt: Date;
              }
            | undefined;

          try {
            const optimisticConditions = [
              eq(integrations.id, id),
              ne(integrations.provider, "MANUAL"),
              eq(integrations.accountId, auth.accountId),
              eq(integrations.status, existing.status),
              existing.parentIntegrationId === null ||
              existing.parentIntegrationId === undefined
                ? isNull(integrations.parentIntegrationId)
                : eq(
                    integrations.parentIntegrationId,
                    existing.parentIntegrationId,
                  ),
              ...(existing.updatedAt instanceof Date
                ? [eq(integrations.updatedAt, existing.updatedAt)]
                : []),
            ];

            [row] = await tx
              .update(integrations)
              .set({
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.status !== undefined ? { status: input.status } : {}),
                ...(parentChanged ? { parentIntegrationId } : {}),
                ...(mergedConfig !== undefined ? { config: mergedConfig } : {}),
                ...(encryptedCredentials !== undefined
                  ? { encryptedCredentials }
                  : {}),
                updatedAt: now,
              })
              .where(and(...optimisticConditions))
              .returning({
                id: integrations.id,
                accountId: integrations.accountId,
                parentIntegrationId: integrations.parentIntegrationId,
                name: integrations.name,
                type: integrations.type,
                provider: integrations.provider,
                status: integrations.status,
                config: integrations.config,
                lastSyncAt: integrations.lastSyncAt,
                createdAt: integrations.createdAt,
                updatedAt: integrations.updatedAt,
              });
          } catch (err: unknown) {
            if (isActiveBoundCourierUniqueViolation(err)) {
              throw new ConflictError(
                "This marketplace integration already has an active bound courier integration.",
              );
            }
            throw err;
          }

          if (!row) {
            const [stillExists] = await tx
              .select({ id: integrations.id })
              .from(integrations)
              .where(
                and(
                  eq(integrations.id, id),
                  ne(integrations.provider, "MANUAL"),
                  eq(integrations.accountId, auth.accountId),
                ),
              )
              .limit(1);

            if (!stillExists) {
              throw new NotFoundError(`Integration '${id}' was not found.`);
            }

            if (attempt < MAX_UPDATE_RETRIES - 1) {
              continue;
            }

            throw new ConflictError(
              "Integration was modified concurrently. Please retry.",
            );
          }

          const cascadeDeactivatedIds =
            existing.type === IntegrationType.MARKETPLACE &&
            existing.status !== IntegrationStatus.INACTIVE &&
            row.status === IntegrationStatus.INACTIVE
              ? await cascadeDeactivateDependentCouriersInTx(
                  tx,
                  auth,
                  { id: row.id, provider: row.provider },
                  now,
                )
              : [];

          await tx.insert(auditLogs).values({
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
            action: "INTEGRATION_UPDATED",
            resource: "integration",
            resourceId: id,
            changes: {
              name: input.name,
              status: input.status,
              parentIntegrationId: row.parentIntegrationId,
              credentialsRotated: Boolean(input.credentials),
              ...(cascadeDeactivatedIds.length > 0
                ? { cascadeDeactivatedIds }
                : {}),
            },
          });

          return row;
        }

        throw new ConflictError(
          "Integration was modified concurrently. Please retry.",
        );
      });

      return toIntegrationDto(updated);
    },

    async deactivateIntegration(auth: AuthContext, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: integrations.id,
            name: integrations.name,
            type: integrations.type,
            status: integrations.status,
            provider: integrations.provider,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, id),
              ne(integrations.provider, "MANUAL"),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundError(`Integration '${id}' was not found.`);
        }

        if (existing.status === "INACTIVE") {
          return;
        }

        const now = new Date();
        await tx
          .update(integrations)
          .set({
            status: "INACTIVE",
            updatedAt: now,
          })
          .where(
            and(
              eq(integrations.id, id),
              ne(integrations.provider, "MANUAL"),
              eq(integrations.accountId, auth.accountId),
            ),
          );

        const cascadeDeactivatedIds =
          existing.type === IntegrationType.MARKETPLACE
            ? await cascadeDeactivateDependentCouriersInTx(
                tx,
                auth,
                { id: existing.id, provider: existing.provider },
                now,
              )
            : [];

        await tx.insert(outboxEvents).values({
          accountId: auth.accountId,
          eventType: "deactivateIntegrationWorkflow",
          aggregateType: "integration",
          aggregateId: id,
          deduplicationKey: `integration-deactivate:${id}:${now.getTime()}`,
          payload: {
            integrationId: id,
            accountId: auth.accountId,
            provider: existing.provider,
            deactivatedAt: now.toISOString(),
          },
        });

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "INTEGRATION_DEACTIVATED",
          resource: "integration",
          resourceId: id,
          changes: {
            previousStatus: existing.status,
            newStatus: "INACTIVE",
            ...(cascadeDeactivatedIds.length > 0
              ? { cascadeDeactivatedIds }
              : {}),
          },
        });
      });
    },

    async triggerOrderSync(
      auth: AuthContext,
      id: string,
    ): Promise<SyncIntegrationResponse> {
      return triggerOrderSyncOperation(
        db,
        oauthOptions.temporalInspector,
        auth,
        id,
      );
    },

    async listOrderSyncRuns(
      auth: AuthContext,
      id: string,
      limit: number = 10,
    ): Promise<ListOrderSyncRunsResponse> {
      return listOrderSyncRunsOperation(
        db,
        oauthOptions.temporalInspector,
        auth,
        id,
        limit,
      );
    },

    async getOrderSyncStatus(
      auth: AuthContext,
      id: string,
      runId: string,
    ): Promise<SyncIntegrationStatusResponse> {
      return getOrderSyncStatusOperation(
        db,
        oauthOptions.temporalInspector,
        auth,
        id,
        runId,
      );
    },

    getAllegroOAuthConfig(): AllegroOAuthConfigResponse {
      return getAllegroOAuthConfigOperation(oauthOptions);
    },

    async startAllegroOAuth(
      auth: AuthContext,
      input: AllegroOAuthStartRequest,
    ): Promise<AllegroOAuthStartResponse> {
      return startAllegroOAuthOperation(
        db,
        getVault,
        oauthOptions,
        auth,
        input,
      );
    },

    async exchangeAllegroOAuth(
      auth: AuthContext,
      input: AllegroOAuthExchangeRequest,
    ): Promise<AllegroOAuthExchangeResponse> {
      return exchangeAllegroOAuthOperation(
        db,
        getVault,
        oauthOptions,
        auth,
        input,
      );
    },
  };
}
