import { and, eq, inArray, ne } from "drizzle-orm";
import type { AuthContext } from "@openbase/authorization";
import { auditLogs, integrations, type DbClient } from "@openbase/database";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  readLinkedMarketplaceIntegrationId,
  validateAllegroCredentials,
  validateAllegroWzaConfig,
  validateAllegroWzaCredentials,
  validateInPostCredentials,
  type Integration,
  type IntegrationConfig,
} from "@openbase/contracts";
import {
  getCourierBindingMode,
  getCourierProviderDescriptor,
  isMarketplaceBoundCourierProvider,
  isRecord,
} from "@openbase/integrations-core";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";
import { assertSafeIntegrationBaseUrl } from "./url-safety";

export type DbTransaction = Parameters<
  Parameters<DbClient["transaction"]>[0]
>[0];

type DbIntegrationType = (typeof integrations.$inferSelect)["type"];
type DbIntegrationStatus = (typeof integrations.$inferSelect)["status"];

export const INTEGRATION_TYPE_MAP: Readonly<
  Record<DbIntegrationType, IntegrationType>
> = {
  MARKETPLACE: IntegrationType.MARKETPLACE,
  COURIER: IntegrationType.COURIER,
  INVOICE: IntegrationType.INVOICE,
};

export const INTEGRATION_STATUS_MAP: Readonly<
  Record<DbIntegrationStatus, IntegrationStatus>
> = {
  ACTIVE: IntegrationStatus.ACTIVE,
  INACTIVE: IntegrationStatus.INACTIVE,
  ERROR: IntegrationStatus.ERROR,
};

export function toIntegrationDto(row: {
  id: string;
  accountId: string;
  parentIntegrationId?: string | null;
  name: string;
  type: DbIntegrationType;
  provider: string;
  status: DbIntegrationStatus;
  config: IntegrationConfig;
  lastSyncAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): Integration {
  const type = INTEGRATION_TYPE_MAP[row.type];
  return {
    id: row.id,
    accountId: row.accountId,
    parentIntegrationId: row.parentIntegrationId ?? null,
    bindingMode: getCourierBindingMode(type, row.provider),
    name: row.name,
    type,
    provider: row.provider,
    status: INTEGRATION_STATUS_MAP[row.status],
    config: row.config,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function assertValidProviderCredentials(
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

export function isActiveBoundCourierUniqueViolation(error: unknown): boolean {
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

export async function cascadeDeactivateDependentCouriersInTx(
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

export async function resolveAndValidateParentBinding(params: {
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
