import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  orderSyncRuns,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  OrderSyncRunStatus,
  OrderSyncTriggerSource,
  OUTBOX_WORKFLOW_MAP,
  PROVIDER_BASE_URLS,
  getExpectedIntegrationTypeForProvider,
  readLinkedMarketplaceIntegrationId,
  validateAllegroCredentials,
  validateAllegroWzaConfig,
  validateAllegroWzaCredentials,
  validateInPostCredentials,
  type AllegroOAuthConfigResponse,
  type AllegroOAuthExchangeRequest,
  type AllegroOAuthExchangeResponse,
  type AllegroOAuthStartRequest,
  type AllegroOAuthStartResponse,
  type CreateIntegrationRequest,
  type Integration,
  type IntegrationSummary,
  type ListOrderSyncRunsResponse,
  type OrderSyncRun,
  type SyncIntegrationResponse,
  type SyncIntegrationStatusResponse,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import {
  getCourierBindingMode,
  getCourierProviderDescriptor,
  isMarketplaceBoundCourierProvider,
  isRecord,
} from "@openbase/integrations-core";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import type { TemporalWorkflowInspector } from "../lib/temporal-status";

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
  parentIntegrationId?: string | null;
  name: string;
  type: string;
  provider: string;
  status: string;
  config: Record<string, unknown>;
  lastSyncAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): Integration {
  const type = INTEGRATION_TYPE_MAP[row.type] ?? IntegrationType.MARKETPLACE;
  return {
    id: row.id,
    accountId: row.accountId,
    parentIntegrationId: row.parentIntegrationId ?? null,
    bindingMode: getCourierBindingMode(type, row.provider),
    name: row.name,
    type,
    provider: row.provider,
    status: INTEGRATION_STATUS_MAP[row.status] ?? IntegrationStatus.ACTIVE,
    config: row.config,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isPrivateOrReservedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    !normalized.includes(".") ||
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

  if (normalized === CoreIntegrationProvider.ALLEGRO_WZA) {
    const result = validateAllegroWzaCredentials(credentials);
    if (!result.valid) {
      const fields = result.errors.map((issue) => issue.field).join(", ");
      throw new UnprocessableEntityError(
        `Invalid ALLEGRO_WZA credentials (${fields}).`,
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

function isActiveBoundCourierUniqueViolation(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }
  if (
    error["code"] === "23505" &&
    error["constraint_name"] === "integrations_active_parent_courier_uidx"
  ) {
    return true;
  }
  if ("cause" in error && error["cause"] !== undefined) {
    return isActiveBoundCourierUniqueViolation(error["cause"]);
  }
  return false;
}

async function cascadeDeactivateDependentCouriersInTx(
  tx: DbTransaction,
  auth: AuthContext,
  parent: {
    readonly id: string;
    readonly provider: string;
  },
  now: Date,
): Promise<string[]> {
  const dependentRows = await tx
    .select({
      id: integrations.id,
      status: integrations.status,
      provider: integrations.provider,
    })
    .from(integrations)
    .where(
      and(
        eq(integrations.accountId, auth.accountId),
        eq(integrations.parentIntegrationId, parent.id),
        ne(integrations.status, "INACTIVE"),
      ),
    );

  if (dependentRows.length === 0) {
    return [];
  }

  const dependentIds = dependentRows.map((row) => row.id);
  const updatedRows = await tx
    .update(integrations)
    .set({
      status: "INACTIVE",
      updatedAt: now,
    })
    .where(
      and(
        eq(integrations.accountId, auth.accountId),
        eq(integrations.parentIntegrationId, parent.id),
        ne(integrations.status, "INACTIVE"),
        inArray(integrations.id, dependentIds),
      ),
    )
    .returning({ id: integrations.id });

  const updatedIdSet = new Set(updatedRows.map((row) => row.id));
  const cascadeDeactivatedIds: string[] = [];

  for (const dep of dependentRows) {
    if (!updatedIdSet.has(dep.id)) {
      continue;
    }
    cascadeDeactivatedIds.push(dep.id);
    await tx.insert(auditLogs).values({
      accountId: auth.accountId,
      actorId: auth.actorId,
      actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
      action: "INTEGRATION_CASCADE_DEACTIVATED",
      resource: "integration",
      resourceId: dep.id,
      changes: {
        parentIntegrationId: parent.id,
        parentProvider: parent.provider,
        previousStatus: dep.status,
        newStatus: "INACTIVE",
      },
    });
  }

  return cascadeDeactivatedIds;
}

async function resolveAndValidateParentBinding(params: {
  readonly tx: DbTransaction;
  readonly accountId: string;
  readonly type: IntegrationType | string;
  readonly provider: string;
  readonly resultingStatus: IntegrationStatus | string;
  readonly explicitParentIntegrationId?: string | null;
  readonly existingParentIntegrationId?: string | null;
  readonly existingIntegrationId?: string;
  readonly config: Record<string, unknown>;
  readonly explicitConfig?: Record<string, unknown>;
  readonly credentials?: Record<string, unknown>;
}): Promise<{
  readonly parentIntegrationId: string | null;
  readonly syncedConfig: Record<string, unknown>;
}> {
  const {
    tx,
    accountId,
    type,
    provider,
    resultingStatus,
    explicitParentIntegrationId,
    existingParentIntegrationId,
    existingIntegrationId,
    config,
    explicitConfig,
    credentials,
  } = params;
  const normalizedType =
    typeof type === "string" ? type.trim().toUpperCase() : "";
  const normalizedProvider =
    typeof provider === "string" ? provider.trim().toUpperCase() : "";
  const isBoundCourier =
    normalizedType === IntegrationType.COURIER &&
    isMarketplaceBoundCourierProvider(normalizedProvider);

  if (normalizedProvider === CoreIntegrationProvider.ALLEGRO_WZA) {
    const result = validateAllegroWzaConfig(config);
    if (!result.valid) {
      const detail = result.errors
        .map((issue) => `${issue.field}: ${issue.message}`)
        .join("; ");
      throw new UnprocessableEntityError(
        `Invalid ALLEGRO_WZA configuration (${detail}).`,
      );
    }
  }

  if (!isBoundCourier) {
    if (
      typeof explicitParentIntegrationId === "string" &&
      explicitParentIntegrationId.trim().length > 0
    ) {
      throw new UnprocessableEntityError(
        `Integration provider '${normalizedProvider}' (${normalizedType}) does not support parentIntegrationId binding.`,
      );
    }
    return {
      parentIntegrationId: null,
      syncedConfig: config,
    };
  }

  const descriptor = getCourierProviderDescriptor(normalizedProvider);
  const configLinkedId = readLinkedMarketplaceIntegrationId(config);
  const explicitConfigLinkedId =
    readLinkedMarketplaceIntegrationId(explicitConfig);
  const credentialsLinkedId =
    credentials &&
    typeof credentials["linkedMarketplaceIntegrationId"] === "string" &&
    credentials["linkedMarketplaceIntegrationId"].trim().length > 0
      ? credentials["linkedMarketplaceIntegrationId"].trim()
      : null;
  const trimmedExplicit =
    typeof explicitParentIntegrationId === "string" &&
    explicitParentIntegrationId.trim().length > 0
      ? explicitParentIntegrationId.trim()
      : null;

  if (
    trimmedExplicit &&
    explicitConfigLinkedId &&
    trimmedExplicit !== explicitConfigLinkedId
  ) {
    throw new UnprocessableEntityError(
      "parentIntegrationId must match config.linkedMarketplaceIntegrationId when both are provided.",
    );
  }

  const trimmedExistingParent =
    existingParentIntegrationId && existingParentIntegrationId.trim().length > 0
      ? existingParentIntegrationId.trim()
      : null;

  const resolvedParentId =
    trimmedExplicit ??
    explicitConfigLinkedId ??
    trimmedExistingParent ??
    configLinkedId;

  if (!resolvedParentId) {
    throw new UnprocessableEntityError(
      `${normalizedProvider} requires parentIntegrationId referencing an active ${descriptor.requiredParentProvider ?? "MARKETPLACE"} integration.`,
    );
  }

  if (credentialsLinkedId && credentialsLinkedId !== resolvedParentId) {
    throw new UnprocessableEntityError(
      `${normalizedProvider} credentials.linkedMarketplaceIntegrationId must match parentIntegrationId.`,
    );
  }

  if (existingIntegrationId && resolvedParentId === existingIntegrationId) {
    throw new UnprocessableEntityError(
      "An integration cannot reference itself as parentIntegrationId.",
    );
  }

  const parentQuery = tx
    .select({
      id: integrations.id,
      name: integrations.name,
      type: integrations.type,
      provider: integrations.provider,
      status: integrations.status,
    })
    .from(integrations)
    .where(
      and(
        eq(integrations.id, resolvedParentId),
        eq(integrations.accountId, accountId),
      ),
    )
    .limit(1);

  const [linked] =
    resultingStatus === IntegrationStatus.ACTIVE
      ? await parentQuery.for("update")
      : await parentQuery;

  const requiredParentProvider =
    descriptor.requiredParentProvider?.toUpperCase();
  if (
    !linked ||
    linked.type !== IntegrationType.MARKETPLACE ||
    (requiredParentProvider &&
      linked.provider.toUpperCase() !== requiredParentProvider)
  ) {
    throw new UnprocessableEntityError(
      `parentIntegrationId must reference a ${requiredParentProvider ?? "MARKETPLACE"} marketplace integration belonging to the same account.`,
    );
  }

  if (resultingStatus === IntegrationStatus.ACTIVE) {
    if (linked.status !== IntegrationStatus.ACTIVE) {
      throw new UnprocessableEntityError(
        `Cannot activate ${normalizedProvider} because parent marketplace '${linked.name}' is ${linked.status}.`,
      );
    }

    if (descriptor.maxActivePerParent === 1) {
      const conflictWhere = existingIntegrationId
        ? and(
            eq(integrations.accountId, accountId),
            eq(integrations.parentIntegrationId, resolvedParentId),
            eq(integrations.type, IntegrationType.COURIER),
            eq(integrations.status, IntegrationStatus.ACTIVE),
            ne(integrations.id, existingIntegrationId),
          )
        : and(
            eq(integrations.accountId, accountId),
            eq(integrations.parentIntegrationId, resolvedParentId),
            eq(integrations.type, IntegrationType.COURIER),
            eq(integrations.status, IntegrationStatus.ACTIVE),
          );

      const [existingActiveSibling] = await tx
        .select({
          id: integrations.id,
          name: integrations.name,
        })
        .from(integrations)
        .where(conflictWhere)
        .limit(1);

      if (existingActiveSibling) {
        throw new ConflictError(
          `Marketplace '${linked.name}' already has an active bound courier integration ('${existingActiveSibling.name}'). Deactivate it before activating another.`,
        );
      }
    }
  }

  return {
    parentIntegrationId: resolvedParentId,
    syncedConfig: {
      ...config,
      linkedMarketplaceIntegrationId: resolvedParentId,
    },
  };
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

function sanitizeSyncErrorMessage(raw: string): string {
  const cleaned = raw
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /(access_token|refresh_token|client_secret)=[^&\s]+/gi,
      "$1=[REDACTED]",
    )
    .trim();
  if (cleaned.length === 0) {
    return "Order synchronization failed.";
  }
  return cleaned.length > 500 ? `${cleaned.slice(0, 497)}...` : cleaned;
}

function toOrderSyncRunStatus(status: string): OrderSyncRunStatus {
  switch (status) {
    case "RUNNING":
      return OrderSyncRunStatus.RUNNING;
    case "COMPLETED":
      return OrderSyncRunStatus.COMPLETED;
    case "FAILED":
      return OrderSyncRunStatus.FAILED;
    default:
      return OrderSyncRunStatus.PENDING;
  }
}

function toOrderSyncTriggerSource(source: string): OrderSyncTriggerSource {
  switch (source) {
    case "INITIAL":
      return OrderSyncTriggerSource.INITIAL;
    case "SCHEDULED":
      return OrderSyncTriggerSource.SCHEDULED;
    default:
      return OrderSyncTriggerSource.MANUAL;
  }
}

function toOrderSyncRunDto(
  row: typeof orderSyncRuns.$inferSelect,
): OrderSyncRun {
  return {
    id: row.id,
    accountId: row.accountId,
    integrationId: row.integrationId,
    outboxEventId: row.outboxEventId,
    workflowId: row.workflowId,
    triggerSource: toOrderSyncTriggerSource(row.triggerSource),
    status: toOrderSyncRunStatus(row.status),
    fetchedCount: row.fetchedCount,
    persistedCount: row.persistedCount,
    pagesProcessed: row.pagesProcessed,
    lastProcessedCursor: row.lastProcessedCursor,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type DbReadWrite = Pick<DbClient, "select" | "update">;

/**
 * Reconciles active (`PENDING` or `RUNNING`) order sync runs for an integration
 * against authoritative outbox and Temporal execution state rather than fixed
 * wall-clock cutoffs. Every recovery update is conditional on the current run
 * status to avoid racing with concurrent dispatcher or worker transitions.
 */
async function reconcileActiveOrderSyncRuns(
  db: DbReadWrite,
  accountId: string,
  integrationId: string,
  temporalInspector?: TemporalWorkflowInspector,
): Promise<void> {
  const activeRuns = await db
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.accountId, accountId),
        eq(orderSyncRuns.integrationId, integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    );

  if (activeRuns.length === 0) {
    return;
  }

  const now = new Date();

  for (const run of activeRuns) {
    if (run.status === "PENDING") {
      const [outboxRow] = run.outboxEventId
        ? await db
            .select({
              id: outboxEvents.id,
              status: outboxEvents.status,
              lastError: outboxEvents.lastError,
            })
            .from(outboxEvents)
            .where(eq(outboxEvents.id, run.outboxEventId))
            .limit(1)
        : await db
            .select({
              id: outboxEvents.id,
              status: outboxEvents.status,
              lastError: outboxEvents.lastError,
            })
            .from(outboxEvents)
            .where(
              and(
                eq(outboxEvents.accountId, accountId),
                eq(outboxEvents.aggregateType, "order_sync_run"),
                eq(outboxEvents.aggregateId, run.id),
              ),
            )
            .limit(1);

      if (!outboxRow) {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "OUTBOX_EVENT_MISSING",
            errorMessage:
              "Outbox dispatch event for this order sync run is missing and cannot be recovered.",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "PENDING"),
            ),
          );
        continue;
      }

      if (outboxRow.status === "FAILED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "OUTBOX_DISPATCH_FAILED",
            errorMessage: sanitizeSyncErrorMessage(
              outboxRow.lastError ??
                "Failed to dispatch order sync workflow to Temporal.",
            ),
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "PENDING"),
            ),
          );
        continue;
      }

      if (
        outboxRow.status === "PROCESSED" &&
        run.workflowId &&
        temporalInspector
      ) {
        const execution = await temporalInspector.describeWorkflow(
          run.workflowId,
        );
        if (execution.kind === "FAILED") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "FAILED",
              errorCode: execution.errorCode,
              errorMessage: sanitizeSyncErrorMessage(execution.errorMessage),
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        } else if (execution.kind === "NOT_FOUND") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "FAILED",
              errorCode: "WORKFLOW_NOT_FOUND",
              errorMessage:
                "Dispatched Temporal workflow execution was not found.",
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        } else if (execution.kind === "COMPLETED") {
          await db
            .update(orderSyncRuns)
            .set({
              status: "COMPLETED",
              completedAt: now,
              updatedAt: now,
            })
            .where(
              and(
                eq(orderSyncRuns.id, run.id),
                eq(orderSyncRuns.status, "PENDING"),
              ),
            );
        }
      }

      continue;
    }

    if (run.status === "RUNNING" && run.workflowId && temporalInspector) {
      const execution = await temporalInspector.describeWorkflow(
        run.workflowId,
      );
      if (execution.kind === "FAILED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: execution.errorCode,
            errorMessage: sanitizeSyncErrorMessage(execution.errorMessage),
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      } else if (execution.kind === "NOT_FOUND") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "FAILED",
            errorCode: "WORKFLOW_NOT_FOUND",
            errorMessage:
              "Temporal workflow execution for this order sync run is no longer present.",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      } else if (execution.kind === "COMPLETED") {
        await db
          .update(orderSyncRuns)
          .set({
            status: "COMPLETED",
            completedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(orderSyncRuns.id, run.id),
              eq(orderSyncRuns.status, "RUNNING"),
            ),
          );
      }
    }
  }
}

async function enqueueOrderSyncRunInTx(
  tx: DbTransaction,
  accountId: string,
  integrationId: string,
  triggerSource: "MANUAL" | "INITIAL",
): Promise<{ run: typeof orderSyncRuns.$inferSelect; created: boolean }> {
  const [existingActive] = await tx
    .select()
    .from(orderSyncRuns)
    .where(
      and(
        eq(orderSyncRuns.accountId, accountId),
        eq(orderSyncRuns.integrationId, integrationId),
        inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
      ),
    )
    .orderBy(desc(orderSyncRuns.createdAt))
    .limit(1);

  if (existingActive) {
    return { run: existingActive, created: false };
  }

  // Partial unique index `order_sync_runs_active_integration_uidx` prevents concurrent active runs.
  // `onConflictDoNothing()` handles concurrent inserts gracefully without aborting the transaction.
  const [insertedRun] = await tx
    .insert(orderSyncRuns)
    .values({
      accountId,
      integrationId,
      triggerSource,
      status: "PENDING",
    })
    .onConflictDoNothing()
    .returning();

  if (!insertedRun) {
    const [concurrentActive] = await tx
      .select()
      .from(orderSyncRuns)
      .where(
        and(
          eq(orderSyncRuns.accountId, accountId),
          eq(orderSyncRuns.integrationId, integrationId),
          inArray(orderSyncRuns.status, ["PENDING", "RUNNING"]),
        ),
      )
      .orderBy(desc(orderSyncRuns.createdAt))
      .limit(1);

    if (!concurrentActive) {
      throw new Error("Failed to create or locate active order sync run.");
    }
    return { run: concurrentActive, created: false };
  }

  const workflowId = `sync-orders:${insertedRun.id}`;
  const [outboxRow] = await tx
    .insert(outboxEvents)
    .values({
      accountId,
      eventType: OUTBOX_WORKFLOW_MAP.syncOrdersWorkflow,
      aggregateType: "order_sync_run",
      aggregateId: insertedRun.id,
      deduplicationKey: workflowId,
      payload: {
        integrationId,
        syncRunId: insertedRun.id,
        ...(triggerSource === "INITIAL" ? { ensureSchedule: true } : {}),
      },
    })
    .returning({ id: outboxEvents.id });

  if (!outboxRow) {
    throw new Error("Failed to enqueue order sync outbox event.");
  }

  const [linkedRun] = await tx
    .update(orderSyncRuns)
    .set({
      outboxEventId: outboxRow.id,
      workflowId,
      updatedAt: new Date(),
    })
    .where(eq(orderSyncRuns.id, insertedRun.id))
    .returning();

  return {
    run: linkedRun ?? {
      ...insertedRun,
      outboxEventId: outboxRow.id,
      workflowId,
    },
    created: true,
  };
}

async function enqueueInitialMarketplaceSyncsInTx(
  tx: DbTransaction,
  accountId: string,
  integrationId: string,
): Promise<void> {
  await enqueueOrderSyncRunInTx(tx, accountId, integrationId, "INITIAL");
  await tx.insert(outboxEvents).values({
    accountId,
    eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
    aggregateType: "integration",
    aggregateId: integrationId,
    deduplicationKey: `sync-marketplace-offers:initial:${integrationId}`,
    payload: {
      integrationId,
      ensureSchedule: true,
    },
  });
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
        .where(eq(integrations.accountId, auth.accountId))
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
      const [existing] = await db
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

      // Reconcile outside the transaction so we never hold a DB tx open across Temporal RPCs.
      await reconcileActiveOrderSyncRuns(
        db,
        auth.accountId,
        existing.id,
        oauthOptions.temporalInspector,
      );

      const { run } = await db.transaction(async (tx) => {
        const result = await enqueueOrderSyncRunInTx(
          tx,
          auth.accountId,
          existing.id,
          "MANUAL",
        );

        if (result.created) {
          await tx.insert(auditLogs).values({
            accountId: auth.accountId,
            actorId: auth.actorId,
            actorType: auth.actorType === "user" ? "USER" : "SYSTEM",
            action: "INTEGRATION_SYNC_TRIGGERED",
            resource: "integration",
            resourceId: existing.id,
            changes: {
              provider: existing.provider,
              syncRunId: result.run.id,
              outboxEventId: result.run.outboxEventId,
              workflowId: result.run.workflowId,
            },
          });
        }

        return result;
      });

      return toOrderSyncRunDto(run);
    },

    async listOrderSyncRuns(
      auth: AuthContext,
      id: string,
    ): Promise<ListOrderSyncRunsResponse> {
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

      await reconcileActiveOrderSyncRuns(
        db,
        auth.accountId,
        id,
        oauthOptions.temporalInspector,
      );

      const rows = await db
        .select()
        .from(orderSyncRuns)
        .where(
          and(
            eq(orderSyncRuns.accountId, auth.accountId),
            eq(orderSyncRuns.integrationId, id),
          ),
        )
        .orderBy(desc(orderSyncRuns.createdAt))
        .limit(10);

      return {
        data: rows.map(toOrderSyncRunDto),
      };
    },

    async getOrderSyncStatus(
      auth: AuthContext,
      id: string,
      syncRunId: string,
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

      await reconcileActiveOrderSyncRuns(
        db,
        auth.accountId,
        id,
        oauthOptions.temporalInspector,
      );

      const [run] = await db
        .select()
        .from(orderSyncRuns)
        .where(
          and(
            eq(orderSyncRuns.id, syncRunId),
            eq(orderSyncRuns.accountId, auth.accountId),
            eq(orderSyncRuns.integrationId, id),
          ),
        )
        .limit(1);

      if (!run) {
        throw new NotFoundError(
          `Order sync run '${syncRunId}' for integration '${id}' was not found.`,
        );
      }

      return toOrderSyncRunDto(run);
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
      const tokenUrl = `${authBaseUrl}/auth/oauth/token`;
      const tokenBodyParams = new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: state.redirectUri,
      });

      const tokenRes = await fetcher(tokenUrl, {
        method: "POST",
        headers: {
          Authorization: basicAuth,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: tokenBodyParams.toString(),
        signal: AbortSignal.timeout(15_000),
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
