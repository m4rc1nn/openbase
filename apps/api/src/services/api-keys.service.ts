import { and, desc, eq } from "drizzle-orm";
import { apiKeys, auditLogs, type DbClient } from "@openbase/database";
import { generateApiKey } from "@openbase/security";
import {
  getDisallowedScopesForRole,
  hasAllScopes,
  isRole,
  parsePermissions,
  type AuthContext,
} from "@openbase/authorization";
import {
  PROBLEM_TYPES,
  type ApiKeySummary,
  type CreateApiKeyRequest,
  type CreateApiKeyResponse,
} from "@openbase/contracts";
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

export interface ApiKeysService {
  listApiKeys(auth: AuthContext): Promise<ApiKeySummary[]>;
  createApiKey(
    auth: AuthContext,
    input: CreateApiKeyRequest,
  ): Promise<CreateApiKeyResponse>;
  revokeApiKey(auth: AuthContext, id: string): Promise<void>;
}

function assertUserActor(auth: AuthContext): void {
  if (auth.actorType !== "user") {
    throw new ForbiddenError(
      "Only authenticated user identities may manage API keys.",
      PROBLEM_TYPES.USER_IDENTITY_REQUIRED,
    );
  }
}

export function createDrizzleApiKeysService(db: DbClient): ApiKeysService {
  return {
    async listApiKeys(auth: AuthContext): Promise<ApiKeySummary[]> {
      assertUserActor(auth);

      const rows = await db
        .select({
          id: apiKeys.id,
          accountId: apiKeys.accountId,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          role: apiKeys.role,
          scopes: apiKeys.scopes,
          createdBy: apiKeys.createdBy,
          expiresAt: apiKeys.expiresAt,
          revokedAt: apiKeys.revokedAt,
          lastUsedAt: apiKeys.lastUsedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.accountId, auth.accountId))
        .orderBy(desc(apiKeys.createdAt));

      const summaries: ApiKeySummary[] = [];
      for (const row of rows) {
        if (!isRole(row.role)) {
          continue;
        }
        const validatedScopes = parsePermissions(row.scopes);
        if (!validatedScopes) {
          continue;
        }
        summaries.push({
          id: row.id,
          accountId: row.accountId,
          name: row.name,
          keyPrefix: row.keyPrefix,
          role: row.role,
          scopes: validatedScopes,
          createdBy: row.createdBy,
          expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
          revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
          lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        });
      }

      return summaries;
    },

    async createApiKey(
      auth: AuthContext,
      input: CreateApiKeyRequest,
    ): Promise<CreateApiKeyResponse> {
      assertUserActor(auth);

      const disallowedScopes = getDisallowedScopesForRole(
        input.role,
        input.scopes,
      );
      if (disallowedScopes.length > 0) {
        throw new UnprocessableEntityError(
          `Role '${input.role}' does not permit scopes: ${disallowedScopes.join(", ")}.`,
        );
      }

      if (!hasAllScopes(auth, input.scopes)) {
        throw new ForbiddenError(
          "Cannot create an API key with permissions beyond your own granted scopes.",
        );
      }

      const generated = generateApiKey();
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;

      const created = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(apiKeys)
          .values({
            accountId: auth.accountId,
            name: input.name,
            keyPrefix: generated.keyPrefix,
            keyHash: generated.keyHash,
            role: input.role,
            scopes: [...input.scopes],
            createdBy: auth.actorId,
            expiresAt,
          })
          .returning({
            id: apiKeys.id,
            accountId: apiKeys.accountId,
            name: apiKeys.name,
            keyPrefix: apiKeys.keyPrefix,
            role: apiKeys.role,
            scopes: apiKeys.scopes,
            createdBy: apiKeys.createdBy,
            expiresAt: apiKeys.expiresAt,
            revokedAt: apiKeys.revokedAt,
            lastUsedAt: apiKeys.lastUsedAt,
            createdAt: apiKeys.createdAt,
          });

        if (!inserted) {
          throw new Error("Failed to insert API key record.");
        }

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: "USER",
          action: "API_KEY_CREATED",
          resource: "api_key",
          resourceId: inserted.id,
          changes: {
            name: inserted.name,
            keyPrefix: inserted.keyPrefix,
            role: inserted.role,
            scopes: inserted.scopes,
          },
        });

        return inserted;
      });

      return {
        apiKey: {
          id: created.id,
          accountId: created.accountId,
          name: created.name,
          keyPrefix: created.keyPrefix,
          role: input.role,
          scopes: [...input.scopes],
          createdBy: created.createdBy,
          expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
          revokedAt: created.revokedAt ? created.revokedAt.toISOString() : null,
          lastUsedAt: created.lastUsedAt
            ? created.lastUsedAt.toISOString()
            : null,
          createdAt: created.createdAt.toISOString(),
        },
        plaintextKey: generated.plaintextKey,
      };
    },

    async revokeApiKey(auth: AuthContext, id: string): Promise<void> {
      assertUserActor(auth);

      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: apiKeys.id,
            revokedAt: apiKeys.revokedAt,
            keyPrefix: apiKeys.keyPrefix,
          })
          .from(apiKeys)
          .where(and(eq(apiKeys.id, id), eq(apiKeys.accountId, auth.accountId)))
          .limit(1);

        if (!existing) {
          throw new NotFoundError(`API key '${id}' was not found.`);
        }

        if (existing.revokedAt !== null) {
          return;
        }

        const now = new Date();
        await tx
          .update(apiKeys)
          .set({ revokedAt: now })
          .where(
            and(eq(apiKeys.id, id), eq(apiKeys.accountId, auth.accountId)),
          );

        await tx.insert(auditLogs).values({
          accountId: auth.accountId,
          actorId: auth.actorId,
          actorType: "USER",
          action: "API_KEY_REVOKED",
          resource: "api_key",
          resourceId: id,
          changes: {
            keyPrefix: existing.keyPrefix,
            revokedAt: now.toISOString(),
          },
        });
      });
    },
  };
}
