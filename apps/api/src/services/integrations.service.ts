import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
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
  OUTBOX_WORKFLOW_MAP,
  PROVIDER_BASE_URLS,
  getExpectedIntegrationTypeForProvider,
  validateAllegroCredentials,
  validateInPostCredentials,
  type AllegroOAuthConfigResponse,
  type AllegroOAuthExchangeRequest,
  type AllegroOAuthExchangeResponse,
  type AllegroOAuthStartRequest,
  type AllegroOAuthStartResponse,
  type CreateIntegrationRequest,
  type Integration,
  type SyncIntegrationResponse,
  type SyncIntegrationStatusResponse,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

export interface IntegrationsOAuthOptions {
  readonly allegroClientId?: string;
  readonly allegroClientSecret?: string;
  readonly allegroRedirectUri?: string;
  readonly stateSecret?: string;
  readonly fetcher?: typeof fetch;
}

export interface IntegrationsService {
  listIntegrations(auth: AuthContext): Promise<Integration[]>;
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
  getOrderSyncStatus(
    auth: AuthContext,
    id: string,
    outboxEventId: string,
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

const INTEGRATION_TYPE_MAP: Readonly<Record<string, IntegrationType>> = {
  MARKETPLACE: IntegrationType.MARKETPLACE,
  COURIER: IntegrationType.COURIER,
  INVOICE: IntegrationType.INVOICE,
};

const INTEGRATION_STATUS_MAP: Readonly<Record<string, IntegrationStatus>> = {
  ACTIVE: IntegrationStatus.ACTIVE,
  INACTIVE: IntegrationStatus.INACTIVE,
  ERROR: IntegrationStatus.ERROR,
};

function toIntegrationDto(row: {
  id: string;
  accountId: string;
  name: string;
  type: string;
  provider: string;
  status: string;
  config: Record<string, unknown>;
  lastSyncAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): Integration {
  return {
    id: row.id,
    accountId: row.accountId,
    name: row.name,
    type: INTEGRATION_TYPE_MAP[row.type] ?? IntegrationType.MARKETPLACE,
    provider: row.provider,
    status: INTEGRATION_STATUS_MAP[row.status] ?? IntegrationStatus.ACTIVE,
    config: row.config,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const MANUAL_SYNC_DEDUP_WINDOW_MS = 30_000;

function isPrivateOrReservedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized === "0.0.0.0" ||
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("::ffff:")
  ) {
    return true;
  }

  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  if (
    /^(fc|fd)[0-9a-f]{2}:/i.test(normalized) ||
    /^fe[89ab][0-9a-f]:/i.test(normalized)
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(
    normalized,
  );
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

export function assertSafeIntegrationBaseUrl(
  baseUrl: unknown,
  isProduction: boolean = process.env.NODE_ENV === "production",
): void {
  if (baseUrl === undefined || baseUrl === null) {
    return;
  }
  if (typeof baseUrl !== "string") {
    throw new UnprocessableEntityError("Invalid baseUrl: expected a string.");
  }

  const trimmed = baseUrl.trim();
  if (trimmed.length === 0) {
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: must be a well-formed HTTP(S) URL.",
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: only HTTP(S) protocols are allowed.",
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: embedded credentials are not allowed.",
    );
  }

  if (isProduction) {
    if (parsed.protocol !== "https:") {
      throw new UnprocessableEntityError(
        "Invalid baseUrl: HTTPS is required in production.",
      );
    }
    if (isPrivateOrReservedHost(parsed.hostname)) {
      throw new UnprocessableEntityError(
        "Invalid baseUrl: private, loopback, or link-local hosts are not allowed in production.",
      );
    }
  }
}

function assertValidProviderCredentials(
  provider: string,
  credentials: Record<string, unknown>,
): void {
  assertSafeIntegrationBaseUrl(credentials["baseUrl"]);

  const normalized = provider.trim().toUpperCase();
  if (normalized === CoreIntegrationProvider.ALLEGRO) {
    const result = validateAllegroCredentials(credentials);
    if (!result.valid) {
      const fields = result.errors.map((issue) => issue.field).join(", ");
      throw new UnprocessableEntityError(
        `Invalid ALLEGRO credentials (${fields}).`,
      );
    }
    return;
  }

  if (normalized === CoreIntegrationProvider.INPOST) {
    const result = validateInPostCredentials(credentials);
    if (!result.valid) {
      const fields = result.errors.map((issue) => issue.field).join(", ");
      throw new UnprocessableEntityError(
        `Invalid INPOST credentials (${fields}).`,
      );
    }
  }
}

const ALLEGRO_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

interface AllegroOAuthStatePayload {
  readonly accountId: string;
  readonly integrationId: string | null;
  readonly name: string;
  readonly sandbox: boolean;
  readonly redirectUri: string;
  readonly encryptedClientApp?: {
    readonly ciphertext: string;
    readonly iv: string;
    readonly tag: string;
  };
  readonly exp: number;
}

const pendingAllegroOAuthStates = new Map<string, AllegroOAuthStatePayload>();

function pruneExpiredAllegroOAuthStates(now: number): void {
  for (const [key, entry] of pendingAllegroOAuthStates) {
    if (entry.exp < now) {
      pendingAllegroOAuthStates.delete(key);
    }
  }
}

function resolveAllegroAuthBaseUrl(sandbox: boolean): string {
  return sandbox
    ? "https://allegro.pl.allegrosandbox.pl"
    : "https://allegro.pl";
}

function consumeAllegroOAuthState(
  stateToken: string,
  expectedAccountId: string,
): AllegroOAuthStatePayload {
  const now = Date.now();
  pruneExpiredAllegroOAuthStates(now);
  const payload = pendingAllegroOAuthStates.get(stateToken);
  if (!payload) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session was not found or expired. Please try connecting again.",
    );
  }
  pendingAllegroOAuthStates.delete(stateToken);

  if (payload.accountId !== expectedAccountId) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 state does not match the authenticated account.",
    );
  }
  if (payload.exp < now) {
    throw new UnprocessableEntityError(
      "Allegro OAuth2 authorization session expired. Please try connecting again.",
    );
  }
  return payload;
}

function buildAllegroConfigMeta(
  credentials: Readonly<Record<string, unknown>>,
  existingConfig: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const hasRefresh =
    typeof credentials["refreshToken"] === "string" &&
    credentials["refreshToken"].trim().length > 0;
  const rawExpires = credentials["tokenExpiresAt"];
  let tokenExpiresAt: string | null = null;
  if (typeof rawExpires === "number" && Number.isFinite(rawExpires)) {
    tokenExpiresAt = new Date(rawExpires).toISOString();
  } else if (typeof rawExpires === "string" && rawExpires.trim().length > 0) {
    tokenExpiresAt = rawExpires.trim();
  }

  return {
    ...existingConfig,
    authMode: hasRefresh ? "oauth" : "manual",
    hasRefreshToken: hasRefresh,
    ...(tokenExpiresAt ? { tokenExpiresAt } : {}),
    authError: null,
  };
}

type DbTransaction = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

async function enqueueInitialMarketplaceSyncsInTx(
  tx: DbTransaction,
  accountId: string,
  integrationId: string,
): Promise<void> {
  await tx.insert(outboxEvents).values([
    {
      accountId,
      eventType: "syncOrdersWorkflow",
      aggregateType: "integration",
      aggregateId: integrationId,
      deduplicationKey: `sync-orders:initial:${integrationId}`,
      payload: {
        workflowType: "syncOrdersWorkflow",
        args: [{ integrationId }],
      },
    },
    {
      accountId,
      eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
      aggregateType: "integration",
      aggregateId: integrationId,
      deduplicationKey: `sync-marketplace-offers:initial:${integrationId}`,
      payload: {
        integrationId,
      },
    },
  ]);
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
        .where(eq(integrations.accountId, auth.accountId))
        .orderBy(desc(integrations.createdAt));

      return rows.map(toIntegrationDto);
    },

    async getIntegration(auth: AuthContext, id: string): Promise<Integration> {
      const [row] = await db
        .select({
          id: integrations.id,
          accountId: integrations.accountId,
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
        const [inserted] = await tx
          .insert(integrations)
          .values({
            accountId: auth.accountId,
            name: input.name,
            type: input.type,
            provider: normalizedProvider,
            status: "ACTIVE",
            encryptedCredentials: encrypted,
            config: initialConfig,
          })
          .returning({
            id: integrations.id,
            accountId: integrations.accountId,
            name: integrations.name,
            type: integrations.type,
            provider: integrations.provider,
            status: integrations.status,
            config: integrations.config,
            lastSyncAt: integrations.lastSyncAt,
            createdAt: integrations.createdAt,
            updatedAt: integrations.updatedAt,
          });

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
        const [existing] = await tx
          .select({
            id: integrations.id,
            provider: integrations.provider,
            config: integrations.config,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, id),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundError(`Integration '${id}' was not found.`);
        }

        if (input.credentials) {
          assertValidProviderCredentials(existing.provider, input.credentials);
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

        const mergedConfig =
          input.credentials !== undefined &&
          existing.provider === CoreIntegrationProvider.ALLEGRO
            ? buildAllegroConfigMeta(input.credentials, baseMergedConfig)
            : input.config !== undefined
              ? baseMergedConfig
              : undefined;

        const [row] = await tx
          .update(integrations)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(mergedConfig !== undefined ? { config: mergedConfig } : {}),
            ...(encryptedCredentials !== undefined
              ? { encryptedCredentials }
              : {}),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(integrations.id, id),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .returning({
            id: integrations.id,
            accountId: integrations.accountId,
            name: integrations.name,
            type: integrations.type,
            provider: integrations.provider,
            status: integrations.status,
            config: integrations.config,
            lastSyncAt: integrations.lastSyncAt,
            createdAt: integrations.createdAt,
            updatedAt: integrations.updatedAt,
          });

        if (!row) {
          throw new NotFoundError(`Integration '${id}' was not found.`);
        }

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
            credentialsRotated: Boolean(input.credentials),
          },
        });

        return row;
      });

      return toIntegrationDto(updated);
    },

    async deactivateIntegration(auth: AuthContext, id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: integrations.id,
            status: integrations.status,
            provider: integrations.provider,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, id),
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
              eq(integrations.accountId, auth.accountId),
            ),
          );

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
          },
        });
      });
    },

    async triggerOrderSync(
      auth: AuthContext,
      id: string,
    ): Promise<SyncIntegrationResponse> {
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: integrations.id,
            type: integrations.type,
            status: integrations.status,
            provider: integrations.provider,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, id),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundError(`Integration '${id}' was not found.`);
        }

        if (existing.type !== IntegrationType.MARKETPLACE) {
          throw new UnprocessableEntityError(
            `Integration '${id}' is of type '${existing.type}'; only MARKETPLACE integrations support order sync.`,
          );
        }

        if (existing.status !== IntegrationStatus.ACTIVE) {
          throw new UnprocessableEntityError(
            `Integration '${id}' is not active.`,
          );
        }

        const [inflightSync] = await tx
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.accountId, auth.accountId),
              eq(outboxEvents.aggregateType, "integration"),
              eq(outboxEvents.aggregateId, existing.id),
              eq(outboxEvents.eventType, "syncOrdersWorkflow"),
              inArray(outboxEvents.status, ["PENDING", "PROCESSING"]),
            ),
          )
          .limit(1);

        if (inflightSync) {
          return {
            outboxEventId: inflightSync.id,
            integrationId: existing.id,
            status: "PENDING",
          };
        }

        const now = new Date();
        const dedupBucket = Math.floor(
          now.getTime() / MANUAL_SYNC_DEDUP_WINDOW_MS,
        );
        const deduplicationKey = `sync-orders:manual:${existing.id}:${dedupBucket}`;

        const [outboxRow] = await tx
          .insert(outboxEvents)
          .values({
            accountId: auth.accountId,
            eventType: "syncOrdersWorkflow",
            aggregateType: "integration",
            aggregateId: existing.id,
            deduplicationKey,
            payload: {
              workflowType: "syncOrdersWorkflow",
              args: [{ integrationId: existing.id }],
            },
          })
          .onConflictDoNothing({ target: outboxEvents.deduplicationKey })
          .returning({ id: outboxEvents.id });

        if (!outboxRow) {
          const [existingByKey] = await tx
            .select({ id: outboxEvents.id })
            .from(outboxEvents)
            .where(eq(outboxEvents.deduplicationKey, deduplicationKey))
            .limit(1);
          if (!existingByKey) {
            throw new Error("Failed to enqueue order sync outbox event.");
          }
          return {
            outboxEventId: existingByKey.id,
            integrationId: existing.id,
            status: "PENDING",
          };
        }

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
          action: "INTEGRATION_SYNC_TRIGGERED",
          resource: "integration",
          resourceId: existing.id,
          changes: {
            provider: existing.provider,
            outboxEventId: outboxRow.id,
          },
        });

        return {
          outboxEventId: outboxRow.id,
          integrationId: existing.id,
          status: "PENDING",
        };
      });
    },

    async getOrderSyncStatus(
      auth: AuthContext,
      id: string,
      outboxEventId: string,
    ): Promise<SyncIntegrationStatusResponse> {
      const [existing] = await db
        .select({ id: integrations.id })
        .from(integrations)
        .where(
          and(
            eq(integrations.id, id),
            eq(integrations.accountId, auth.accountId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundError(`Integration '${id}' was not found.`);
      }

      const [event] = await db
        .select({
          id: outboxEvents.id,
          status: outboxEvents.status,
          lastError: outboxEvents.lastError,
          processedAt: outboxEvents.processedAt,
        })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.id, outboxEventId),
            eq(outboxEvents.accountId, auth.accountId),
            eq(outboxEvents.aggregateType, "integration"),
            eq(outboxEvents.aggregateId, id),
            eq(outboxEvents.eventType, "syncOrdersWorkflow"),
          ),
        )
        .limit(1);

      if (!event) {
        throw new NotFoundError(
          `Sync job '${outboxEventId}' for integration '${id}' was not found.`,
        );
      }

      const normalizedStatus =
        event.status === "PROCESSING" ||
        event.status === "PROCESSED" ||
        event.status === "FAILED"
          ? event.status
          : "PENDING";

      return {
        outboxEventId: event.id,
        integrationId: id,
        status: normalizedStatus,
        lastError: event.lastError,
        processedAt: event.processedAt ? event.processedAt.toISOString() : null,
      };
    },

    getAllegroOAuthConfig(): AllegroOAuthConfigResponse {
      const configured = Boolean(
        oauthOptions.allegroClientId && oauthOptions.allegroClientSecret,
      );
      return {
        configured,
        defaultRedirectUri: oauthOptions.allegroRedirectUri ?? null,
      };
    },

    async startAllegroOAuth(
      auth: AuthContext,
      input: AllegroOAuthStartRequest,
    ): Promise<AllegroOAuthStartResponse> {
      const redirectUri =
        input.redirectUri?.trim() || oauthOptions.allegroRedirectUri?.trim();
      if (!redirectUri) {
        throw new UnprocessableEntityError(
          "Allegro OAuth2 redirect URI is required.",
        );
      }

      let resolvedName = input.name?.trim() || "Allegro";
      let resolvedSandbox = Boolean(input.sandbox);
      let resolvedIntegrationId: string | null = null;
      let storedClientId: string | undefined;
      let storedClientSecret: string | undefined;

      if (input.integrationId) {
        const [existing] = await db
          .select({
            id: integrations.id,
            name: integrations.name,
            provider: integrations.provider,
            config: integrations.config,
            encryptedCredentials: integrations.encryptedCredentials,
          })
          .from(integrations)
          .where(
            and(
              eq(integrations.id, input.integrationId),
              eq(integrations.accountId, auth.accountId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundError(
            `Integration '${input.integrationId}' was not found.`,
          );
        }
        if (existing.provider !== CoreIntegrationProvider.ALLEGRO) {
          throw new UnprocessableEntityError(
            `Integration '${input.integrationId}' is not an ALLEGRO integration.`,
          );
        }

        resolvedIntegrationId = existing.id;
        resolvedName = input.name?.trim() || existing.name;
        if (input.sandbox === undefined) {
          resolvedSandbox = existing.config["sandbox"] === true;
        }
        const prevDecrypted = getVault().decrypt(existing.encryptedCredentials);
        if (typeof prevDecrypted["clientId"] === "string") {
          storedClientId = prevDecrypted["clientId"].trim() || undefined;
        }
        if (typeof prevDecrypted["clientSecret"] === "string") {
          storedClientSecret =
            prevDecrypted["clientSecret"].trim() || undefined;
        }
      }

      const uiClientId = input.clientId?.trim() || undefined;
      const uiClientSecret = input.clientSecret?.trim() || undefined;
      const clientId =
        uiClientId || storedClientId || oauthOptions.allegroClientId?.trim();
      const clientSecret =
        uiClientSecret ||
        storedClientSecret ||
        oauthOptions.allegroClientSecret?.trim();

      if (!clientId || !clientSecret) {
        throw new UnprocessableEntityError(
          "Allegro Client ID and Client Secret are required.",
        );
      }

      const usedNonEnvClientApp = Boolean(
        uiClientId || uiClientSecret || storedClientId || storedClientSecret,
      );
      const encryptedClientApp = usedNonEnvClientApp
        ? getVault().encrypt({ clientId, clientSecret })
        : undefined;

      const now = Date.now();
      pruneExpiredAllegroOAuthStates(now);
      const state = randomBytes(24).toString("hex");
      pendingAllegroOAuthStates.set(state, {
        accountId: auth.accountId,
        integrationId: resolvedIntegrationId,
        name: resolvedName,
        sandbox: resolvedSandbox,
        redirectUri,
        ...(encryptedClientApp ? { encryptedClientApp } : {}),
        exp: now + ALLEGRO_OAUTH_STATE_TTL_MS,
      });

      const authBaseUrl = resolveAllegroAuthBaseUrl(resolvedSandbox);
      const authorizeUrl = `${authBaseUrl}/auth/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;

      return { authorizeUrl, redirectUri };
    },

    async exchangeAllegroOAuth(
      auth: AuthContext,
      input: AllegroOAuthExchangeRequest,
    ): Promise<AllegroOAuthExchangeResponse> {
      const state = consumeAllegroOAuthState(input.state, auth.accountId);

      const vault = getVault();
      let clientId = oauthOptions.allegroClientId?.trim();
      let clientSecret = oauthOptions.allegroClientSecret?.trim();
      let persistClientApp = false;

      if (state.encryptedClientApp) {
        const decryptedApp = vault.decrypt(state.encryptedClientApp);
        if (
          typeof decryptedApp["clientId"] === "string" &&
          typeof decryptedApp["clientSecret"] === "string"
        ) {
          clientId = decryptedApp["clientId"].trim();
          clientSecret = decryptedApp["clientSecret"].trim();
          persistClientApp = true;
        }
      }

      if (!clientId || !clientSecret) {
        throw new UnprocessableEntityError(
          "Allegro Client ID and Client Secret are required.",
        );
      }

      const authBaseUrl = resolveAllegroAuthBaseUrl(state.sandbox);
      const basicAuth =
        "Basic " +
        Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      const fetcher = oauthOptions.fetcher ?? fetch;
      const tokenUrl = `${authBaseUrl}/auth/oauth/token?grant_type=authorization_code&code=${encodeURIComponent(input.code)}&redirect_uri=${encodeURIComponent(state.redirectUri)}`;

      const tokenRes = await fetcher(tokenUrl, {
        method: "POST",
        headers: {
          Authorization: basicAuth,
        },
      });

      const tokenBody: unknown = await tokenRes.json().catch(() => null);
      const tokenEntries =
        typeof tokenBody === "object" &&
        tokenBody !== null &&
        !Array.isArray(tokenBody)
          ? new Map<string, unknown>(Object.entries(tokenBody))
          : new Map<string, unknown>();

      const accessToken = tokenEntries.get("access_token");
      const refreshToken = tokenEntries.get("refresh_token");
      const expiresIn = tokenEntries.get("expires_in");

      if (
        !tokenRes.ok ||
        typeof accessToken !== "string" ||
        accessToken.length === 0
      ) {
        const errDesc =
          typeof tokenEntries.get("error_description") === "string"
            ? String(tokenEntries.get("error_description"))
            : typeof tokenEntries.get("error") === "string"
              ? String(tokenEntries.get("error"))
              : `HTTP ${tokenRes.status}`;
        throw new UnprocessableEntityError(
          `Allegro token exchange failed: ${errDesc}`,
        );
      }

      const expiresInSec =
        typeof expiresIn === "number" && Number.isFinite(expiresIn)
          ? expiresIn
          : 43_200;
      const tokenExpiresAtMs = Date.now() + expiresInSec * 1000;
      const refreshTokenStr =
        typeof refreshToken === "string" && refreshToken.length > 0
          ? refreshToken
          : undefined;

      const baseUrl = state.sandbox
        ? PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].sandbox
        : PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO].production;

      if (state.integrationId) {
        const integrationId = state.integrationId;
        const updatedRow = await db.transaction(async (tx) => {
          const [existing] = await tx
            .select()
            .from(integrations)
            .where(
              and(
                eq(integrations.id, integrationId),
                eq(integrations.accountId, auth.accountId),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new NotFoundError(
              `Integration '${integrationId}' was not found.`,
            );
          }

          const prevDecrypted = vault.decrypt(existing.encryptedCredentials);
          const nextCredentials: Record<string, unknown> = {
            ...prevDecrypted,
            accessToken,
            ...(refreshTokenStr ? { refreshToken: refreshTokenStr } : {}),
            ...(persistClientApp ? { clientId, clientSecret } : {}),
            tokenExpiresAt: tokenExpiresAtMs,
            baseUrl,
          };
          const encrypted = vault.encrypt(nextCredentials);
          const nextConfig = buildAllegroConfigMeta(nextCredentials, {
            ...(existing.config ?? {}),
            sandbox: state.sandbox,
          });

          const [row] = await tx
            .update(integrations)
            .set({
              name: state.name,
              status: "ACTIVE",
              encryptedCredentials: encrypted,
              config: nextConfig,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(integrations.id, integrationId),
                eq(integrations.accountId, auth.accountId),
              ),
            )
            .returning({
              id: integrations.id,
              accountId: integrations.accountId,
              name: integrations.name,
              type: integrations.type,
              provider: integrations.provider,
              status: integrations.status,
              config: integrations.config,
              lastSyncAt: integrations.lastSyncAt,
              createdAt: integrations.createdAt,
              updatedAt: integrations.updatedAt,
            });

          if (!row) {
            throw new NotFoundError(
              `Integration '${integrationId}' was not found.`,
            );
          }

          await tx.insert(auditLogs).values({
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
            action: "INTEGRATION_UPDATED",
            resource: "integration",
            resourceId: row.id,
            changes: {
              name: row.name,
              status: row.status,
              credentialsRotated: true,
              oauthReconnected: true,
            },
          });

          return row;
        });

        return {
          integration: toIntegrationDto(updatedRow),
          mode: "reconnected",
        };
      }

      const nextCredentials: Record<string, unknown> = {
        accessToken,
        ...(refreshTokenStr ? { refreshToken: refreshTokenStr } : {}),
        ...(persistClientApp ? { clientId, clientSecret } : {}),
        tokenExpiresAt: tokenExpiresAtMs,
        baseUrl,
      };
      const encrypted = vault.encrypt(nextCredentials);
      const nextConfig = buildAllegroConfigMeta(nextCredentials, {
        sandbox: state.sandbox,
      });

      const createdRow = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(integrations)
          .values({
            accountId: auth.accountId,
            name: state.name,
            type: IntegrationType.MARKETPLACE,
            provider: CoreIntegrationProvider.ALLEGRO,
            status: "ACTIVE",
            encryptedCredentials: encrypted,
            config: nextConfig,
          })
          .returning({
            id: integrations.id,
            accountId: integrations.accountId,
            name: integrations.name,
            type: integrations.type,
            provider: integrations.provider,
            status: integrations.status,
            config: integrations.config,
            lastSyncAt: integrations.lastSyncAt,
            createdAt: integrations.createdAt,
            updatedAt: integrations.updatedAt,
          });

        if (!inserted) {
          throw new Error("Failed to create Allegro integration.");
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
            oauthConnected: true,
          },
        });

        await enqueueInitialMarketplaceSyncsInTx(
          tx,
          auth.accountId,
          inserted.id,
        );

        return inserted;
      });

      return {
        integration: toIntegrationDto(createdRow),
        mode: "created",
      };
    },
  };
}
