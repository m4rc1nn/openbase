import { and, desc, eq } from "drizzle-orm";
import {
  auditLogs,
  integrations,
  outboxEvents,
  type DbClient,
} from "@openbase/database";
import type { CredentialVault } from "@openbase/security";
import type { AuthContext } from "@openbase/authorization";
import {
  IntegrationStatus,
  IntegrationType,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { NotFoundError } from "../lib/errors/domain-errors";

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
      const vault = getVault();
      const encrypted = vault.encrypt(input.credentials);
      const normalizedProvider = input.provider.trim().toUpperCase();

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

        const encryptedCredentials = input.credentials
          ? getVault().encrypt(input.credentials)
          : undefined;

        const [row] = await tx
          .update(integrations)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.config !== undefined ? { config: input.config } : {}),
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
  };
}
