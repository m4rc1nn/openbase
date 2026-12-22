import {
  and,
  bulkEditSelections,
  eq,
  gt,
  lt,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import {
  BulkEditEntityType,
  MAX_BULK_EDIT_PREVIEW_CHUNK,
  type BulkEditSelectionResponse,
  type CreateBulkEditSelectionRequest,
} from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../../lib/errors/domain-errors";

const SELECTION_TTL_MS = 60 * 60 * 1000;

export interface BulkEditSelectionsService {
  createSelection(
    auth: AuthContext,
    input: CreateBulkEditSelectionRequest,
  ): Promise<BulkEditSelectionResponse>;
  getSelection(
    auth: AuthContext,
    selectionId: string,
  ): Promise<BulkEditSelectionResponse>;
}

function toBulkEditEntityType(raw: string): BulkEditEntityType {
  if (raw === BulkEditEntityType.SETS) {
    return BulkEditEntityType.SETS;
  }
  if (raw === BulkEditEntityType.MARKETPLACE_OFFERS) {
    return BulkEditEntityType.MARKETPLACE_OFFERS;
  }
  return BulkEditEntityType.PRODUCTS;
}

export function createDrizzleBulkEditSelectionsService(
  db: DbClient,
): BulkEditSelectionsService {
  return {
    async createSelection(
      auth: AuthContext,
      input: CreateBulkEditSelectionRequest,
    ): Promise<BulkEditSelectionResponse> {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SELECTION_TTL_MS);
      const uniqueIds = Array.from(new Set(input.entityIds));

      // Opportunistic cleanup of expired selections for this tenant
      await db
        .delete(bulkEditSelections)
        .where(
          and(
            eq(bulkEditSelections.accountId, auth.accountId),
            lt(bulkEditSelections.expiresAt, now),
          ),
        );

      const [created] = await db
        .insert(bulkEditSelections)
        .values({
          accountId: auth.accountId,
          createdByUserId: auth.actorType === "user" ? auth.actorId : null,
          entityType: input.entityType,
          entityIds: uniqueIds,
          expiresAt,
        })
        .returning();

      if (!created) {
        throw new Error("Failed to persist bulk edit selection.");
      }

      return {
        id: created.id,
        entityType: toBulkEditEntityType(created.entityType),
        entityIds: created.entityIds,
        count: created.entityIds.length,
        expiresAt: created.expiresAt.toISOString(),
      };
    },

    async getSelection(
      auth: AuthContext,
      selectionId: string,
    ): Promise<BulkEditSelectionResponse> {
      const now = new Date();
      const conditions = [
        eq(bulkEditSelections.accountId, auth.accountId),
        eq(bulkEditSelections.id, selectionId),
        gt(bulkEditSelections.expiresAt, now),
      ];
      if (auth.actorType === "user") {
        conditions.push(eq(bulkEditSelections.createdByUserId, auth.actorId));
      }

      const [row] = await db
        .select()
        .from(bulkEditSelections)
        .where(and(...conditions))
        .limit(1);

      if (!row) {
        throw new NotFoundError("Bulk edit selection not found or expired.");
      }

      return {
        id: row.id,
        entityType: toBulkEditEntityType(row.entityType),
        entityIds: row.entityIds,
        count: row.entityIds.length,
        expiresAt: row.expiresAt.toISOString(),
      };
    },
  };
}

export async function resolveSelectionEntityIds(
  db: DbClient,
  auth: AuthContext,
  expectedEntityType: BulkEditEntityType,
  directIds: readonly string[] | undefined,
  selectionId: string | undefined,
  offset = 0,
  limit = MAX_BULK_EDIT_PREVIEW_CHUNK,
): Promise<{
  readonly ids: readonly string[];
  readonly totalCount: number;
}> {
  if (directIds && directIds.length > 0) {
    const unique = Array.from(new Set(directIds));
    const sliced = unique.slice(offset, offset + limit);
    return {
      ids: sliced,
      totalCount: unique.length,
    };
  }

  if (!selectionId) {
    throw new UnprocessableEntityError(
      "Either entity IDs or selectionId must be provided.",
    );
  }

  const now = new Date();
  const conditions = [
    eq(bulkEditSelections.accountId, auth.accountId),
    eq(bulkEditSelections.id, selectionId),
    eq(bulkEditSelections.entityType, expectedEntityType),
    gt(bulkEditSelections.expiresAt, now),
  ];
  if (auth.actorType === "user") {
    conditions.push(eq(bulkEditSelections.createdByUserId, auth.actorId));
  }

  const [row] = await db
    .select()
    .from(bulkEditSelections)
    .where(and(...conditions))
    .limit(1);

  if (!row) {
    throw new NotFoundError("Bulk edit selection not found or expired.");
  }

  const boundedLimit = Math.min(limit, MAX_BULK_EDIT_PREVIEW_CHUNK);
  return {
    ids: row.entityIds.slice(offset, offset + boundedLimit),
    totalCount: row.entityIds.length,
  };
}
