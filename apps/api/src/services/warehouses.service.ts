import {
  and,
  asc,
  eq,
  inArray,
  incrementVariantRevisionAndEnqueueSyncInTx,
  ensureDefaultWarehouseInTx,
  inventoryLevels,
  inventoryReservations,
  isNull,
  ne,
  warehouses,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import type {
  CreateWarehouseRequest,
  ListWarehousesResponse,
  UpdateWarehouseRequest,
  Warehouse,
} from "@openbase/contracts";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import { isPgUniqueViolation } from "../lib/inventory/errors";

export interface WarehousesService {
  listWarehouses(auth: AuthContext): Promise<ListWarehousesResponse>;
  createWarehouse(
    auth: AuthContext,
    input: CreateWarehouseRequest,
  ): Promise<Warehouse>;
  updateWarehouse(
    auth: AuthContext,
    id: string,
    input: UpdateWarehouseRequest,
  ): Promise<Warehouse>;
}

function toWarehouseDto(row: typeof warehouses.$inferSelect): Warehouse {
  return {
    id: row.id,
    accountId: row.accountId,
    code: row.code,
    name: row.name,
    isDefault: row.isDefault,
    isActive: row.isActive,
    address: row.address ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createDrizzleWarehousesService(
  db: DbClient,
): WarehousesService {
  return {
    async listWarehouses(auth: AuthContext): Promise<ListWarehousesResponse> {
      await db.transaction(async (tx) => {
        await ensureDefaultWarehouseInTx(tx, auth.accountId);
      });

      const rows = await db
        .select()
        .from(warehouses)
        .where(
          and(
            eq(warehouses.accountId, auth.accountId),
            isNull(warehouses.deletedAt),
          ),
        )
        .orderBy(asc(warehouses.code), asc(warehouses.id));

      rows.sort((a, b) => {
        if (a.isDefault !== b.isDefault) {
          return a.isDefault ? -1 : 1;
        }
        return a.code.localeCompare(b.code);
      });

      return {
        data: rows.map(toWarehouseDto),
      };
    },

    async createWarehouse(
      auth: AuthContext,
      input: CreateWarehouseRequest,
    ): Promise<Warehouse> {
      try {
        const created = await db.transaction(async (tx) => {
          await ensureDefaultWarehouseInTx(tx, auth.accountId);
          const now = new Date();

          if (input.isDefault) {
            await tx
              .update(warehouses)
              .set({ isDefault: false, updatedAt: now })
              .where(
                and(
                  eq(warehouses.accountId, auth.accountId),
                  eq(warehouses.isDefault, true),
                  isNull(warehouses.deletedAt),
                ),
              );
          }

          const [row] = await tx
            .insert(warehouses)
            .values({
              accountId: auth.accountId,
              code: input.code,
              name: input.name,
              isDefault: input.isDefault ?? false,
              isActive: true,
              address: input.address ?? null,
              updatedAt: now,
            })
            .returning();

          return row;
        });

        if (!created) {
          throw new Error("Failed to create warehouse.");
        }

        return toWarehouseDto(created);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ConflictError(
            `Warehouse with code '${input.code}' already exists.`,
          );
        }
        throw err;
      }
    },

    async updateWarehouse(
      auth: AuthContext,
      id: string,
      input: UpdateWarehouseRequest,
    ): Promise<Warehouse> {
      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(warehouses)
          .where(
            and(
              eq(warehouses.accountId, auth.accountId),
              eq(warehouses.id, id),
              isNull(warehouses.deletedAt),
            ),
          )
          .for("update");

        if (!existing) {
          throw new NotFoundError(`Warehouse '${id}' not found.`);
        }

        if (input.isDefault === false && existing.isDefault) {
          throw new UnprocessableEntityError(
            "Cannot unset default warehouse directly. Promote another active warehouse to default instead.",
          );
        }

        const nextIsActive = input.isActive ?? existing.isActive;
        const nextIsDefault = input.isDefault ?? existing.isDefault;

        if (!nextIsActive && nextIsDefault) {
          throw new UnprocessableEntityError(
            "Cannot deactivate the default warehouse. Promote another active warehouse to default first.",
          );
        }

        if (!nextIsActive && existing.isActive) {
          const [activeRes] = await tx
            .select({ id: inventoryReservations.id })
            .from(inventoryReservations)
            .where(
              and(
                eq(inventoryReservations.accountId, auth.accountId),
                eq(inventoryReservations.warehouseId, id),
                eq(inventoryReservations.status, "ACTIVE"),
              ),
            )
            .limit(1);

          if (activeRes) {
            throw new ConflictError(
              `Cannot deactivate warehouse '${existing.code}' while active order reservations exist.`,
            );
          }
        }

        const now = new Date();

        if (input.isDefault === true && !existing.isDefault) {
          if (!nextIsActive) {
            throw new UnprocessableEntityError(
              "Default warehouse must be active.",
            );
          }
          await tx
            .update(warehouses)
            .set({ isDefault: false, updatedAt: now })
            .where(
              and(
                eq(warehouses.accountId, auth.accountId),
                eq(warehouses.isDefault, true),
                ne(warehouses.id, id),
                isNull(warehouses.deletedAt),
              ),
            );
        }

        const [row] = await tx
          .update(warehouses)
          .set({
            name: input.name ?? existing.name,
            isDefault: nextIsDefault,
            isActive: nextIsActive,
            address:
              input.address === undefined ? existing.address : input.address,
            updatedAt: now,
          })
          .where(eq(warehouses.id, id))
          .returning();

        // If active status changed, recompute aggregate revisions & enqueue listing syncs
        if (nextIsActive !== existing.isActive) {
          const affectedLevels = await tx
            .select({ variantId: inventoryLevels.variantId })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.accountId, auth.accountId),
                eq(inventoryLevels.warehouseId, id),
              ),
            );

          const variantIds = [
            ...new Set(affectedLevels.map((l) => l.variantId)),
          ].sort();

          if (variantIds.length > 0) {
            await tx
              .select({ id: inventoryLevels.id })
              .from(inventoryLevels)
              .where(
                and(
                  eq(inventoryLevels.accountId, auth.accountId),
                  inArray(inventoryLevels.variantId, variantIds),
                ),
              )
              .for("update");

            for (const variantId of variantIds) {
              await incrementVariantRevisionAndEnqueueSyncInTx(
                tx,
                auth.accountId,
                variantId,
              );
            }
          }
        }

        return row;
      });

      if (!updated) {
        throw new NotFoundError(`Warehouse '${id}' not found.`);
      }

      return toWarehouseDto(updated);
    },
  };
}
