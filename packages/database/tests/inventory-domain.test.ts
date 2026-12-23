import { describe, expect, it } from "vitest";
import { InventoryMovementType } from "@openbase/contracts";
import {
  applyStockAdjustmentInTx,
  compareInventoryLotsFefo,
  deductInventoryLotsFefoInTx,
  fulfillOrderInventoryInTx,
  hashStockAdjustmentRequest,
  InventoryDomainError,
  releaseOrderInventoryInTx,
  reserveOrderInventoryInTx,
  type DbExecutor,
} from "../src/inventory/domain";
import {
  inventoryLevels,
  inventoryLots,
  inventoryMovements,
  inventoryReservations,
  variantInventoryRevisions,
} from "../src/schema/inventory";
import { productListings } from "../src/schema/product-listings";
import { productVariants } from "../src/schema/products";

const ACCOUNT_ID = "01900000-0000-7000-8000-000000000001";
const VARIANT_ID = "01900000-0000-7000-8000-000000000002";
const PRODUCT_ID = "01900000-0000-7000-8000-000000000003";
const ORDER_ID = "01900000-0000-7000-8000-000000000004";
const ORDER_ITEM_ID = "01900000-0000-7000-8000-000000000005";

interface InMemoryLot {
  id: string;
  accountId: string;
  variantId: string;
  sourceMovementId: string | null;
  receivedAt: Date;
  expiresAt: string | null;
  initialQuantity: number;
  remainingQuantity: number;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryLevel {
  id: string;
  accountId: string;
  variantId: string;
  onHand: number;
  reserved: number;
  safetyStock: number;
  stockVersion: number;
  updatedAt: Date;
}

interface InMemoryReservation {
  id: string;
  accountId: string;
  orderId: string;
  orderItemId: string;
  variantId: string;
  quantity: number;
  status: "ACTIVE" | "FULFILLED" | "RELEASED";
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryState {
  level: InMemoryLevel;
  revision: number;
  lots: InMemoryLot[];
  movements: Array<Record<string, unknown> & { id: string; createdAt: Date }>;
  reservations: InMemoryReservation[];
  lotForUpdateCalls: number;
  failOnLotWrite?: string;
}

function createInitialState(
  overrides: Partial<{
    onHand: number;
    reserved: number;
    lots: InMemoryLot[];
    reservations: InMemoryReservation[];
    failOnLotWrite: string;
  }> = {},
): InMemoryState {
  const now = new Date("2026-12-01T10:00:00.000Z");
  return {
    level: {
      id: "lvl-1",
      accountId: ACCOUNT_ID,
      variantId: VARIANT_ID,
      onHand: overrides.onHand ?? 0,
      reserved: overrides.reserved ?? 0,
      safetyStock: 0,
      stockVersion: 0,
      updatedAt: now,
    },
    revision: 0,
    lots: overrides.lots ?? [],
    movements: [],
    reservations: overrides.reservations ?? [],
    lotForUpdateCalls: 0,
    failOnLotWrite: overrides.failOnLotWrite,
  };
}

function cloneState(state: InMemoryState): InMemoryState {
  return {
    level: { ...state.level, updatedAt: new Date(state.level.updatedAt) },
    revision: state.revision,
    lots: state.lots.map((l) => ({
      ...l,
      receivedAt: new Date(l.receivedAt),
      createdAt: new Date(l.createdAt),
      updatedAt: new Date(l.updatedAt),
    })),
    movements: state.movements.map((m) => ({
      ...m,
      createdAt: new Date(m.createdAt),
    })),
    reservations: state.reservations.map((r) => ({
      ...r,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
    })),
    lotForUpdateCalls: state.lotForUpdateCalls,
    failOnLotWrite: state.failOnLotWrite,
  };
}

function makeMockTx(
  state: InMemoryState,
  options: {
    acquireLotLock?: () => Promise<void>;
    releaseLotLock?: () => void;
    lotUpdateDelayMs?: number;
  } = {},
): DbExecutor {
  let seq = 0;

  const variantRow = {
    variant: {
      id: VARIANT_ID,
      accountId: ACCOUNT_ID,
      productId: PRODUCT_ID,
      sku: "SKU-MILK-1L",
      ean: null,
      name: "1L",
      imageUrl: null,
      priceGross: "5.99",
      currency: "PLN",
      vatRate: "5.00",
      weightGrams: null,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      updatedAt: new Date("2026-11-01T00:00:00.000Z"),
      deletedAt: null,
    },
    productName: "Organic Milk",
  };

  const findLotIdInWhere = (expr: unknown): string | undefined => {
    const knownIds = new Set(state.lots.map((l) => l.id));
    const walk = (node: unknown): string | undefined => {
      if (typeof node === "string" && knownIds.has(node)) {
        return node;
      }
      if (!node || typeof node !== "object") {
        return undefined;
      }
      if ("value" in node && typeof node.value === "string") {
        if (knownIds.has(node.value)) {
          return node.value;
        }
      }
      if ("queryChunks" in node && Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) {
          const found = walk(chunk);
          if (found) return found;
        }
      }
      return undefined;
    };
    return walk(expr);
  };

  const getActiveLotsSorted = () =>
    state.lots
      .filter((l) => l.accountId === ACCOUNT_ID && l.remainingQuantity > 0)
      .sort(compareInventoryLotsFefo)
      .map((l) => ({ ...l }));

  const tx = {
    execute: async () => [],
    select: () => ({
      from: (table: unknown) => {
        const resolveRows = (mode?: string): unknown[] => {
          if (table === productVariants) {
            return mode === "innerJoin" ? [variantRow] : [variantRow.variant];
          }
          if (table === inventoryLevels) {
            return [{ ...state.level }];
          }
          if (table === variantInventoryRevisions) {
            return [{ revision: state.revision }];
          }
          if (table === inventoryMovements) {
            return [];
          }
          if (table === inventoryReservations) {
            return state.reservations
              .filter((r) => r.status === "ACTIVE")
              .map((r) => ({ ...r }));
          }
          if (table === productListings) {
            return [];
          }
          if (table === inventoryLots) {
            return getActiveLotsSorted();
          }
          return [];
        };

        const makeResult = (mode?: string) => ({
          innerJoin: () => makeResult("innerJoin"),
          where: () => ({
            limit: async () => resolveRows(mode),
            for: async () => resolveRows(mode),
            orderBy: () => ({
              for: async () => {
                if (table === inventoryLots) {
                  state.lotForUpdateCalls += 1;
                  if (options.acquireLotLock) {
                    await options.acquireLotLock();
                  }
                  return getActiveLotsSorted();
                }
                return resolveRows(mode);
              },
              limit: async () => resolveRows(mode),
            }),
            then: (resolve: (value: unknown[]) => void) =>
              resolve(resolveRows(mode)),
          }),
        });

        return makeResult();
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        if (table === variantInventoryRevisions || table === inventoryLevels) {
          return {
            onConflictDoNothing: async () => [],
          };
        }
        if (table === inventoryMovements) {
          seq += 1;
          const row = {
            id: `01900000-0000-7000-8000-000000001${String(seq).padStart(3, "0")}`,
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            type: values.type,
            deltaOnHand: values.deltaOnHand,
            deltaReserved: values.deltaReserved,
            resultingOnHand: values.resultingOnHand,
            resultingReserved: values.resultingReserved,
            resultingStockVersion: values.resultingStockVersion,
            resultingAggregateRevision: values.resultingAggregateRevision,
            expiresAt: (values.expiresAt as string | null | undefined) ?? null,
            reason: (values.reason as string | null | undefined) ?? null,
            referenceType: values.referenceType,
            referenceId:
              (values.referenceId as string | null | undefined) ?? null,
            idempotencyKey:
              (values.idempotencyKey as string | null | undefined) ?? null,
            requestHash:
              (values.requestHash as string | null | undefined) ?? null,
            actorId: values.actorId,
            actorType: values.actorType,
            createdAt: new Date(
              Date.parse("2026-12-03T10:00:00.000Z") + seq * 1000,
            ),
          };
          state.movements.push(row);
          return {
            returning: async () => [row],
            then: (resolve: (value: unknown[]) => void) => resolve([row]),
          };
        }
        if (table === inventoryLots) {
          return {
            returning: async () => {
              if (state.failOnLotWrite === "insert") {
                throw new Error(
                  "Simulated DB constraint failure on lot insert",
                );
              }
              seq += 1;
              const lot: InMemoryLot = {
                id: `01900000-0000-7000-8000-000000002${String(seq).padStart(3, "0")}`,
                accountId: values.accountId as string,
                variantId: values.variantId as string,
                sourceMovementId:
                  (values.sourceMovementId as string | null) ?? null,
                receivedAt: values.receivedAt as Date,
                expiresAt: (values.expiresAt as string | null) ?? null,
                initialQuantity: values.initialQuantity as number,
                remainingQuantity: values.remainingQuantity as number,
                createdAt: values.createdAt as Date,
                updatedAt: values.updatedAt as Date,
              };
              state.lots.push(lot);
              return [lot];
            },
          };
        }
        if (table === inventoryReservations) {
          seq += 1;
          state.reservations.push({
            id: `res-${seq}`,
            accountId: values.accountId as string,
            orderId: values.orderId as string,
            orderItemId: values.orderItemId as string,
            variantId: values.variantId as string,
            quantity: values.quantity as number,
            status: "ACTIVE",
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          return Promise.resolve([]);
        }
        return {
          onConflictDoNothing: async () => [],
          returning: async () => [],
        };
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async (whereExpr?: unknown) => {
          if (table === variantInventoryRevisions) {
            state.revision += 1;
            return [{ revision: state.revision }];
          }
          if (table === inventoryLevels) {
            if (typeof values.onHand === "number") {
              state.level.onHand = values.onHand;
            }
            if (typeof values.reserved === "number") {
              state.level.reserved = values.reserved;
            }
            if (typeof values.safetyStock === "number") {
              state.level.safetyStock = values.safetyStock;
            }
            if (typeof values.stockVersion === "number") {
              state.level.stockVersion = values.stockVersion;
            }
            if (values.updatedAt instanceof Date) {
              state.level.updatedAt = values.updatedAt;
            }
            return [{ ...state.level }];
          }
          if (table === inventoryLots) {
            if (state.failOnLotWrite === "update") {
              throw new Error("Simulated DB failure on lot update");
            }
            if (options.lotUpdateDelayMs) {
              await new Promise((r) => setTimeout(r, options.lotUpdateDelayMs));
            }
            const targetLotId = findLotIdInWhere(whereExpr);
            const target = targetLotId
              ? state.lots.find((l) => l.id === targetLotId)
              : undefined;
            if (target && typeof values.remainingQuantity === "number") {
              target.remainingQuantity = values.remainingQuantity;
              if (values.updatedAt instanceof Date) {
                target.updatedAt = values.updatedAt;
              }
            }
            return [];
          }
          if (table === inventoryReservations) {
            for (const r of state.reservations) {
              if (r.status === "ACTIVE" && typeof values.status === "string") {
                r.status = values.status as "FULFILLED" | "RELEASED";
              }
            }
            return [];
          }
          return [];
        },
      }),
    }),
  };

  // Support `.where(...).returning()` for update(inventoryLevels) & update(variantInventoryRevisions)
  const rawUpdate = tx.update;
  tx.update = (table: unknown) => ({
    set: (values: Record<string, unknown>) => ({
      where: (whereExpr?: unknown) => {
        const execPromise = rawUpdate(table).set(values).where(whereExpr);
        return {
          returning: async () => execPromise,
          then: (
            resolve: (v: unknown) => void,
            reject?: (e: unknown) => void,
          ) => execPromise.then(resolve, reject),
        };
      },
    }),
  });

  return tx as unknown as DbExecutor;
}

async function runAtomicTx<T>(
  stateRef: { current: InMemoryState },
  fn: (tx: DbExecutor) => Promise<T>,
  options?: Parameters<typeof makeMockTx>[1],
): Promise<T> {
  const workingCopy = cloneState(stateRef.current);
  const tx = makeMockTx(workingCopy, options);
  const result = await fn(tx);
  stateRef.current = workingCopy;
  return result;
}

describe("Inventory Domain Pure Helpers", () => {
  it("produces deterministic request hashes including expiresAt for idempotency checks", () => {
    const h1 = hashStockAdjustmentRequest({
      mode: "DELTA",
      variantId: VARIANT_ID,
      movementType: InventoryMovementType.RECEIPT,
      delta: 10,
      expiresAt: "2027-01-15",
      reason: "Initial stock",
    });
    const h2 = hashStockAdjustmentRequest({
      mode: "DELTA",
      variantId: VARIANT_ID,
      movementType: InventoryMovementType.RECEIPT,
      delta: 10,
      expiresAt: "2027-02-15",
      reason: "Initial stock",
    });
    const h3 = hashStockAdjustmentRequest({
      mode: "DELTA",
      variantId: VARIANT_ID,
      movementType: InventoryMovementType.RECEIPT,
      delta: 10,
      reason: "Initial stock",
    });
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe("Inventory Virtual FEFO Lots & Expiry Date Semantics", () => {
  it("creates lots on DELTA > 0 and deducts FEFO (earliest expiry first, including expired, then undated) on DELTA < 0", async () => {
    const state = createInitialState();
    const tx = makeMockTx(state);

    // 1. Oldest delivery expires LATER (2027-06-01)
    const r1 = await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.RECEIPT,
        delta: 10,
        expiresAt: "2027-06-01",
        reason: "Delivery A",
      },
    });
    expect(r1.movement.expiresAt).toBe("2027-06-01");
    expect(state.lots).toHaveLength(1);
    expect(state.lots[0]?.sourceMovementId).toBe(r1.movement.id);

    // 2. Newer delivery expires SOONER (2027-01-15) — FEFO drains Delivery B before Delivery A
    const r2 = await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.RECEIPT,
        delta: 8,
        expiresAt: "2027-01-15",
        reason: "Delivery B",
      },
    });
    expect(r2.movement.expiresAt).toBe("2027-01-15");

    // 3. Return defaults to expiresAt: null unless explicitly provided (undated -> deducted after dated lots)
    const r3 = await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.RETURN,
        delta: 2,
        reason: "Customer return",
      },
    });
    expect(r3.movement.expiresAt).toBeNull();
    expect(state.lots[2]?.expiresAt).toBeNull();
    expect(state.level.onHand).toBe(20);

    // 4. Negative adjustment (-13) drains Delivery B (earliest expiry: 8 -> 0) and 5 from Delivery A (10 -> 5); undated stays 2
    const r4 = await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.ADJUSTMENT,
        delta: -13,
        reason: "Damaged write-off",
      },
    });
    expect(r4.movement.expiresAt).toBeNull();
    expect(state.level.onHand).toBe(7);
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([5, 0, 2]);
    expect(state.lotForUpdateCalls).toBe(1);

    // 5. Rejects expiresAt on DELTA < 0
    await expect(
      applyStockAdjustmentInTx(tx, {
        accountId: ACCOUNT_ID,
        actorId: "user-1",
        actorType: "USER",
        input: {
          mode: "DELTA",
          variantId: VARIANT_ID,
          movementType: InventoryMovementType.ADJUSTMENT,
          delta: -1,
          expiresAt: "2027-01-15",
          reason: "Invalid expiry on deduction",
        },
      }),
    ).rejects.toMatchObject({ code: "INVALID_EXPIRY_DATE" });
  });

  it("handles SET increase, SET decrease, and SET unchanged correctly", async () => {
    const state = createInitialState({
      onHand: 10,
      lots: [
        {
          id: "lot-a",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-0",
          receivedAt: new Date("2026-11-01T00:00:00.000Z"),
          expiresAt: "2027-01-10",
          initialQuantity: 10,
          remainingQuantity: 10,
          createdAt: new Date("2026-11-01T00:00:00.000Z"),
          updatedAt: new Date("2026-11-01T00:00:00.000Z"),
        },
      ],
    });
    const tx = makeMockTx(state);

    // SET increase 10 -> 16 creates a new lot for +6 with expiresAt
    await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "SET",
        variantId: VARIANT_ID,
        quantity: 16,
        expectedStockVersion: 0,
        expiresAt: "2027-04-01",
        reason: "Stock recount +6",
      },
    });
    expect(state.lots).toHaveLength(2);
    expect(state.lots[1]).toMatchObject({
      initialQuantity: 6,
      remainingQuantity: 6,
      expiresAt: "2027-04-01",
    });

    // SET unchanged 16 -> 16 does NOT create a lot
    await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "SET",
        variantId: VARIANT_ID,
        quantity: 16,
        expectedStockVersion: 1,
        reason: "Recount unchanged",
      },
    });
    expect(state.lots).toHaveLength(2);

    // SET unchanged with expiresAt is rejected
    await expect(
      applyStockAdjustmentInTx(tx, {
        accountId: ACCOUNT_ID,
        actorId: "user-1",
        actorType: "USER",
        input: {
          mode: "SET",
          variantId: VARIANT_ID,
          quantity: 16,
          expectedStockVersion: 2,
          expiresAt: "2027-05-01",
          reason: "Invalid expiry on no-op",
        },
      }),
    ).rejects.toThrow(InventoryDomainError);

    // SET decrease 16 -> 4 deducts 12 FEFO: drains lot-a (2027-01-10: 10 -> 0) and 2 from second lot (2027-04-01: 6 -> 4)
    await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "SET",
        variantId: VARIANT_ID,
        quantity: 4,
        expectedStockVersion: 2,
        reason: "Recount shrink",
      },
    });
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([0, 4]);
    expect(state.level.onHand).toBe(4);
  });

  it("skips already-expired lots on order DISPATCH (deducting soonest valid dated lot, then undated) while manual reductions consume expired lots first", async () => {
    const state = createInitialState({
      onHand: 21,
      lots: [
        {
          id: "lot-expired",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-exp",
          receivedAt: new Date("2026-09-01T00:00:00.000Z"),
          expiresAt: "2020-01-01",
          initialQuantity: 2,
          remainingQuantity: 2,
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
          updatedAt: new Date("2026-09-01T00:00:00.000Z"),
        },
        {
          id: "lot-later",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-later",
          receivedAt: new Date("2026-10-01T00:00:00.000Z"),
          expiresAt: "2099-06-01",
          initialQuantity: 5,
          remainingQuantity: 5,
          createdAt: new Date("2026-10-01T00:00:00.000Z"),
          updatedAt: new Date("2026-10-01T00:00:00.000Z"),
        },
        {
          id: "lot-soonest-valid",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-soon",
          receivedAt: new Date("2026-11-15T00:00:00.000Z"),
          expiresAt: "2099-01-10",
          initialQuantity: 10,
          remainingQuantity: 10,
          createdAt: new Date("2026-11-15T00:00:00.000Z"),
          updatedAt: new Date("2026-11-15T00:00:00.000Z"),
        },
        {
          id: "lot-undated",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: null,
          receivedAt: new Date("2026-08-01T00:00:00.000Z"),
          expiresAt: null,
          initialQuantity: 4,
          remainingQuantity: 4,
          createdAt: new Date("2026-08-01T00:00:00.000Z"),
          updatedAt: new Date("2026-08-01T00:00:00.000Z"),
        },
      ],
    });
    const tx = makeMockTx(state);

    // Reserve 16 -> lots must remain untouched
    await reserveOrderInventoryInTx(tx, {
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      items: [{ orderItemId: ORDER_ITEM_ID, sku: "SKU-MILK-1L", quantity: 16 }],
      actorId: "sys",
      actorType: "SYSTEM",
    });
    expect(state.level.onHand).toBe(21);
    expect(state.level.reserved).toBe(16);
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([2, 5, 10, 4]);

    // Release 16 -> lots still untouched
    await releaseOrderInventoryInTx(tx, {
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      reason: "Order cancelled",
      actorId: "sys",
      actorType: "SYSTEM",
    });
    expect(state.level.reserved).toBe(0);
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([2, 5, 10, 4]);

    // Re-reserve 16 and DISPATCH:
    // Must SKIP lot-expired (remains 2), drain lot-soonest-valid (10 -> 0),
    // drain lot-later (5 -> 0), and take 1 from lot-undated (4 -> 3).
    await reserveOrderInventoryInTx(tx, {
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      items: [{ orderItemId: ORDER_ITEM_ID, sku: "SKU-MILK-1L", quantity: 16 }],
      actorId: "sys",
      actorType: "SYSTEM",
    });
    await fulfillOrderInventoryInTx(tx, {
      accountId: ACCOUNT_ID,
      orderId: ORDER_ID,
      actorId: "packer-1",
      actorType: "USER",
    });
    expect(state.level.onHand).toBe(5);
    expect(state.level.reserved).toBe(0);
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([2, 0, 0, 3]);

    // Manual stock reduction (-3) consumes lot-expired first (2 -> 0) and then 1 from lot-undated (3 -> 2)
    await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.ADJUSTMENT,
        delta: -3,
        reason: "Dispose expired batch and damaged unit",
      },
    });
    expect(state.level.onHand).toBe(2);
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([0, 0, 0, 2]);
  });

  it("never deducts already-expired lots on DISPATCH even when no valid or undated lots remain", async () => {
    const state = createInitialState({
      onHand: 4,
      lots: [
        {
          id: "lot-expired-only",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-exp",
          receivedAt: new Date("2026-09-01T00:00:00.000Z"),
          expiresAt: "2020-01-01",
          initialQuantity: 4,
          remainingQuantity: 4,
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
          updatedAt: new Date("2026-09-01T00:00:00.000Z"),
        },
      ],
    });
    const tx = makeMockTx(state);

    const dispatchResult = await deductInventoryLotsFefoInTx(tx, {
      accountId: ACCOUNT_ID,
      variantId: VARIANT_ID,
      quantity: 3,
      now: new Date("2026-12-03T12:00:00.000Z"),
      includeExpired: false,
    });
    expect(dispatchResult).toEqual({ deducted: 0, shortfall: 3 });
    expect(state.lots[0]?.remainingQuantity).toBe(4);
  });

  it("serializes concurrent FEFO deductions via FOR UPDATE locking without double-deducting the same lot", async () => {
    const state = createInitialState({
      onHand: 10,
      lots: [
        {
          id: "lot-1",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-1",
          receivedAt: new Date("2026-11-01T00:00:00.000Z"),
          expiresAt: "2099-01-10",
          initialQuantity: 6,
          remainingQuantity: 6,
          createdAt: new Date("2026-11-01T00:00:00.000Z"),
          updatedAt: new Date("2026-11-01T00:00:00.000Z"),
        },
        {
          id: "lot-2",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: "mov-2",
          receivedAt: new Date("2026-11-05T00:00:00.000Z"),
          expiresAt: "2099-02-10",
          initialQuantity: 4,
          remainingQuantity: 4,
          createdAt: new Date("2026-11-05T00:00:00.000Z"),
          updatedAt: new Date("2026-11-05T00:00:00.000Z"),
        },
      ],
    });

    // Simulate PostgreSQL FOR UPDATE row lock queue
    let lockChain = Promise.resolve();
    const runSerializedDeduction = async (qty: number) => {
      let release!: () => void;
      const acquired = new Promise<void>((res) => {
        release = res;
      });
      const waitForTurn = lockChain;
      lockChain = lockChain.then(() => acquired);

      const tx = makeMockTx(state, {
        acquireLotLock: () => waitForTurn,
        lotUpdateDelayMs: 5,
      });
      try {
        return await deductInventoryLotsFefoInTx(tx, {
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          quantity: qty,
          now: new Date("2026-12-03T12:00:00.000Z"),
          includeExpired: false,
        });
      } finally {
        release();
      }
    };

    const [resA, resB] = await Promise.all([
      runSerializedDeduction(4),
      runSerializedDeduction(4),
    ]);

    expect(resA).toEqual({ deducted: 4, shortfall: 0 });
    expect(resB).toEqual({ deducted: 4, shortfall: 0 });
    expect(state.lotForUpdateCalls).toBe(2);
    // 6 + 4 = 10 total; 8 deducted sequentially -> lot-1 = 0, lot-2 = 2
    expect(state.lots.map((l) => l.remainingQuantity)).toEqual([0, 2]);
  });

  it("guards expired lot disposal against stale quantity and timestamp", async () => {
    const now = new Date("2026-03-01T10:00:00Z");
    const state = createInitialState({
      onHand: 4,
      lots: [
        {
          id: "past",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: null,
          receivedAt: now,
          expiresAt: "2026-01-01",
          initialQuantity: 4,
          remainingQuantity: 4,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    const tx = makeMockTx(state);
    const params = {
      accountId: ACCOUNT_ID,
      variantId: VARIANT_ID,
      quantity: 4,
      now,
      lotId: "past",
      includeExpired: true,
      expiredOnly: true,
      expectedLotUpdatedAt: now.toISOString(),
    };
    await expect(
      deductInventoryLotsFefoInTx(tx, { ...params, quantity: 3 }),
    ).rejects.toMatchObject({ code: "STOCK_VERSION_CONFLICT" });
    await expect(
      deductInventoryLotsFefoInTx(tx, {
        ...params,
        expectedLotUpdatedAt: "2026-02-01T00:00:00Z",
      }),
    ).rejects.toMatchObject({ code: "STOCK_VERSION_CONFLICT" });
    expect(state.lots[0]?.remainingQuantity).toBe(4);
    expect(await deductInventoryLotsFefoInTx(tx, params)).toEqual({
      deducted: 4,
      shortfall: 0,
    });
    expect(state.lots[0]?.remainingQuantity).toBe(0);
  });

  it("deducts available lot quantity cleanly on historical drift without failing or inventing lots", async () => {
    const state = createInitialState({
      onHand: 10,
      lots: [
        {
          id: "lot-only",
          accountId: ACCOUNT_ID,
          variantId: VARIANT_ID,
          sourceMovementId: null,
          receivedAt: new Date("2026-11-01T00:00:00.000Z"),
          expiresAt: null,
          initialQuantity: 3,
          remainingQuantity: 3,
          createdAt: new Date("2026-11-01T00:00:00.000Z"),
          updatedAt: new Date("2026-11-01T00:00:00.000Z"),
        },
      ],
    });
    const tx = makeMockTx(state);

    // Direct helper reports shortfall = 4 while zeroing lot cleanly
    const result = await deductInventoryLotsFefoInTx(tx, {
      accountId: ACCOUNT_ID,
      variantId: VARIANT_ID,
      quantity: 7,
      now: new Date("2026-12-03T12:00:00.000Z"),
      includeExpired: true,
    });
    expect(result).toEqual({ deducted: 3, shortfall: 4 });
    expect(state.lots).toHaveLength(1);
    expect(state.lots[0]?.remainingQuantity).toBe(0);

    // Stock adjustment also succeeds even when zero active lots remain
    const adj = await applyStockAdjustmentInTx(tx, {
      accountId: ACCOUNT_ID,
      actorId: "user-1",
      actorType: "USER",
      input: {
        mode: "DELTA",
        variantId: VARIANT_ID,
        movementType: InventoryMovementType.ADJUSTMENT,
        delta: -5,
        reason: "Manual write-off",
      },
    });
    expect(adj.level.onHand).toBe(5);
    expect(state.lots).toHaveLength(1);
  });

  it("rolls back the entire stock transaction when lot insert or update fails", async () => {
    // 1. Insert failure rollback
    const insertStateRef = {
      current: createInitialState({ onHand: 5, failOnLotWrite: "insert" }),
    };

    await expect(
      runAtomicTx(insertStateRef, (tx) =>
        applyStockAdjustmentInTx(tx, {
          accountId: ACCOUNT_ID,
          actorId: "user-1",
          actorType: "USER",
          input: {
            mode: "DELTA",
            variantId: VARIANT_ID,
            movementType: InventoryMovementType.RECEIPT,
            delta: 4,
            expiresAt: "2027-03-01",
            reason: "Delivery failing on lot insert",
          },
        }),
      ),
    ).rejects.toThrow("Simulated DB constraint failure on lot insert");

    expect(insertStateRef.current.level.onHand).toBe(5);
    expect(insertStateRef.current.movements).toHaveLength(0);
    expect(insertStateRef.current.lots).toHaveLength(0);

    // 2. Update failure rollback on deduction
    const updateStateRef = {
      current: createInitialState({
        onHand: 10,
        failOnLotWrite: "update",
        lots: [
          {
            id: "lot-1",
            accountId: ACCOUNT_ID,
            variantId: VARIANT_ID,
            sourceMovementId: "mov-1",
            receivedAt: new Date("2026-11-01T00:00:00.000Z"),
            expiresAt: "2027-01-10",
            initialQuantity: 10,
            remainingQuantity: 10,
            createdAt: new Date("2026-11-01T00:00:00.000Z"),
            updatedAt: new Date("2026-11-01T00:00:00.000Z"),
          },
        ],
      }),
    };

    await expect(
      runAtomicTx(updateStateRef, (tx) =>
        applyStockAdjustmentInTx(tx, {
          accountId: ACCOUNT_ID,
          actorId: "user-1",
          actorType: "USER",
          input: {
            mode: "DELTA",
            variantId: VARIANT_ID,
            movementType: InventoryMovementType.ADJUSTMENT,
            delta: -3,
            reason: "Deduction failing on lot update",
          },
        }),
      ),
    ).rejects.toThrow("Simulated DB failure on lot update");

    expect(updateStateRef.current.level.onHand).toBe(10);
    expect(updateStateRef.current.movements).toHaveLength(0);
    expect(updateStateRef.current.lots[0]?.remainingQuantity).toBe(10);
  });
});
