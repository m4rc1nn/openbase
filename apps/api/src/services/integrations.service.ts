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
  getExpectedIntegrationTypeForProvider,
  validateAllegroCredentials,
  validateInPostCredentials,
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

export function createDrizzleIntegrationsService(
  db: DbClient,
  getVault: () => CredentialVault,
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
            config: input.config ?? {},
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
          await tx.insert(outboxEvents).values({
            accountId: auth.accountId,
            eventType: "syncOrdersWorkflow",
            aggregateType: "integration",
            aggregateId: inserted.id,
            deduplicationKey: `sync-orders:initial:${inserted.id}`,
            payload: {
              workflowType: "syncOrdersWorkflow",
              args: [{ integrationId: inserted.id }],
            },
          });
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

        const mergedConfig =
          input.config !== undefined
            ? {
                ...(existing.config ?? {}),
                ...input.config,
              }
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
  };
}
