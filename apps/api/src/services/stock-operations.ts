import { createHash } from "node:crypto";
import type { AuthContext } from "@openbase/authorization";
import {
  computeSellableStock,
  type CountInput,
  type ManualOrder,
  type StockChoice,
} from "@openbase/contracts";
import {
  and,
  eq,
  inArray,
  isNull,
  desc,
  sql,
  products,
  productVariants as v,
  inventoryLevels as l,
  stocktakes as s,
  integrations,
  orders,
  orderItems,
  orderStatusHistory,
  applyStockAdjustmentInTx,
  reserveOrderInventoryInTx,
  type DbClient,
  type DbExecutor,
} from "@openbase/database";
import {
  ConflictError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";
import { mapInventoryDomainError } from "../lib/inventory/errors";

function unique(items: { id: string }[]) {
  if (new Set(items.map((i) => i.id)).size !== items.length)
    throw new UnprocessableEntityError("Duplicate product");
}
export function manualTotal(input: ManualOrder) {
  unique(input.items);
  if (input.payment === "cod" && input.paid)
    throw new UnprocessableEntityError("Cash on delivery must be unpaid");
  const cents = input.items.reduce(
    (sum, i) => sum + i.quantity * i.priceCents,
    input.deliveryCents,
  );
  if (input.payment === "cod" && cents === 0)
    throw new UnprocessableEntityError("Missing amount due");
  if (cents > 999999999999)
    throw new UnprocessableEntityError("Order total too large");
  return (cents / 100).toFixed(2);
}
async function catalog(
  db: DbExecutor,
  accountId: string,
  ids?: string[],
): Promise<StockChoice[]> {
  const rows = await db
    .select({
      id: v.id,
      sku: v.sku,
      ean: v.ean,
      name: v.name,
      product: products.name,
      price: v.priceGross,
      currency: v.currency,
      onHand: l.onHand,
      version: l.stockVersion,
      reserved: l.reserved,
      safety: l.safetyStock,
    })
    .from(v)
    .innerJoin(
      products,
      and(eq(products.id, v.productId), eq(products.accountId, accountId)),
    )
    .leftJoin(l, and(eq(l.variantId, v.id), eq(l.accountId, accountId)))
    .where(
      and(
        eq(v.accountId, accountId),
        isNull(v.deletedAt),
        isNull(products.deletedAt),
        eq(v.kind, "STANDARD"),
        ids ? inArray(v.id, ids) : undefined,
      ),
    )
    .orderBy(v.id);
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    ean: r.ean,
    name:
      r.product === r.name
        ? r.name
        : [r.product, r.name].filter(Boolean).join(" · "),
    currency: r.currency,
    priceCents: Math.round(Number(r.price) * 100),
    onHand: r.onHand ?? 0,
    version: r.version ?? 0,
    sellable: computeSellableStock(
      r.onHand ?? 0,
      r.reserved ?? 0,
      r.safety ?? 0,
    ),
  }));
}
export function stockOperations(db: DbClient) {
  return {
    choices: (auth: AuthContext) => catalog(db, auth.accountId),
    history: (auth: AuthContext) =>
      db
        .select({
          id: s.id,
          scope: s.scope,
          revision: s.revision,
          postedAt: s.postedAt,
          updatedAt: s.updatedAt,
        })
        .from(s)
        .where(eq(s.accountId, auth.accountId))
        .orderBy(desc(s.updatedAt)),
    async sheet(auth: AuthContext, id: string) {
      const [sheet] = await db
        .select()
        .from(s)
        .where(and(eq(s.accountId, auth.accountId), eq(s.id, id)));
      return sheet;
    },
    async save(auth: AuthContext, input: CountInput) {
      const { accountId, actorId, actorType } = auth;
      unique(input.lines);
      return db
        .transaction(async (tx) => {
          const where = and(
            eq(s.accountId, accountId),
            eq(s.id, input.id ?? "00000000-0000-0000-0000-000000000000"),
            eq(s.revision, input.revision),
            isNull(s.postedAt),
            eq(s.scope, input.scope),
          );
          if (input.id) {
            const [existing] = await tx
              .select({ id: s.id })
              .from(s)
              .where(where)
              .for("update");
            if (!existing) throw new ConflictError("Draft changed");
          }
          const current = await catalog(
            tx,
            accountId,
            input.scope === "partial"
              ? input.lines.map((i) => i.id)
              : undefined,
          );
          const byId = new Map(input.lines.map((i) => [i.id, i]));
          if (current.length !== input.lines.length)
            throw new ConflictError("Catalog changed");
          const lines = current.map(
            ({ id, sku, ean, name, onHand, version }) => {
              const row = byId.get(id);
              if (!row || row.version !== version || row.onHand !== onHand)
                throw new ConflictError("Stock changed: " + sku);
              if (input.post && row.count === null)
                throw new UnprocessableEntityError("Missing count");
              return { id, sku, ean, name, onHand, version, count: row.count };
            },
          );
          const now = new Date();
          const data = {
            accountId,
            actor: actorType + "/" + actorId,
            scope: input.scope,
            lines,
            updatedAt: now,
            postedAt: input.post ? now : null,
            revision: input.id ? input.revision + 1 : 1,
          };
          const [sheet] = await (
            input.id
              ? tx.update(s).set(data).where(where)
              : tx.insert(s).values(data)
          ).returning();
          if (!sheet) throw new ConflictError("Draft changed");
          if (input.post)
            for (const row of lines) {
              if (row.count === null || row.count === row.onHand) continue;
              await applyStockAdjustmentInTx(tx, {
                accountId,
                actorId,
                actorType,
                input: {
                  mode: "SET",
                  variantId: row.id,
                  expectedStockVersion: row.version,
                  quantity: row.count,
                  reason: "Inwentaryzacja " + sheet.id,
                },
              });
            }
          return sheet;
        })
        .catch(mapInventoryDomainError);
    },
    async create(auth: AuthContext, input: ManualOrder) {
      const { accountId, actorId, actorType } = auth;
      const totalGross = manualTotal(input);
      const hash = createHash("sha256")
        .update(JSON.stringify(input))
        .digest("hex");
      return db
        .transaction(async (tx) => {
          // Each account has a single inactive local source, never synchronized.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${"manual:" + accountId},0))`,
          );
          let [source] = await tx
            .select({ id: integrations.id })
            .from(integrations)
            .where(
              and(
                eq(integrations.accountId, accountId),
                eq(integrations.provider, "MANUAL"),
                eq(integrations.status, "INACTIVE"),
              ),
            );
          if (!source)
            [source] = await tx
              .insert(integrations)
              .values({
                accountId,
                type: "MARKETPLACE",
                provider: "MANUAL",
                name: "Ręczne",
                status: "INACTIVE",
                encryptedCredentials: { iv: "", tag: "", ciphertext: "" },
              })
              .returning({ id: integrations.id });
          if (!source) throw new ConflictError("Missing source");
          const integrationId = source.id;
          const externalOrderId = "manual-" + input.requestId;
          const [prior] = await tx
            .select({ id: orders.id, metadata: orders.metadata })
            .from(orders)
            .where(
              and(
                eq(orders.accountId, accountId),
                eq(orders.integrationId, integrationId),
                eq(orders.externalOrderId, externalOrderId),
              ),
            );
          if (prior) {
            if (prior.metadata.requestHash !== hash)
              throw new ConflictError("Request already used");
            return { id: prior.id };
          }
          const ids = input.items.map((i) => i.id);
          const variants = await tx
            .select()
            .from(v)
            .where(
              and(
                eq(v.accountId, accountId),
                inArray(v.id, ids),
                isNull(v.deletedAt),
              ),
            )
            .orderBy(v.id)
            .for("share");
          const choices = await catalog(tx, accountId, ids);
          if (
            choices.length !== ids.length ||
            choices.some((c) => c.currency !== "PLN")
          )
            throw new ConflictError("Product unavailable");
          const address = input.address;
          // The fulfillment queue uses PAID for orders ready to pack, including COD.
          const status = input.paid || input.payment === "cod" ? "PAID" : "NEW";
          const [order] = await tx
            .insert(orders)
            .values({
              accountId,
              integrationId,
              externalOrderId,
              customerName: address.name,
              customerEmail: address.email,
              customerPhone: address.phoneNumber,
              deliveryAddress: address,
              totalGross,
              status,
              paymentStatus:
                input.payment === "cod"
                  ? "CASH_ON_DELIVERY"
                  : input.paid
                    ? "PAID"
                    : "UNPAID",
              metadata: {
                source: "MANUAL",
                codSettlement:
                  input.payment === "cod"
                    ? {
                        currency: "PLN",
                        totalDue: totalGross,
                        paidAmount: "0.00",
                      }
                    : undefined,
                requestHash: hash,
                paymentMethod: input.payment,
                deliveryMethod: input.deliveryMethod,
                deliveryCostCurrency: "PLN",
                deliveryCostAmount: (input.deliveryCents / 100).toFixed(2),
                buyerMessage: input.notes,
              },
            })
            .returning({ id: orders.id });
          if (!order) throw new ConflictError("Order creation failed");
          const items = await tx
            .insert(orderItems)
            .values(
              input.items.map((item) => {
                const variant = variants.find((c) => c.id === item.id);
                const choice = choices.find((c) => c.id === item.id);
                if (!variant || !choice)
                  throw new ConflictError("Product unavailable");
                return {
                  orderId: order.id,
                  sku: variant.sku,
                  ean: variant.ean,
                  name: choice.name,
                  imageUrl: variant.imageUrl,
                  quantity: item.quantity,
                  unitPriceGross: (item.priceCents / 100).toFixed(2),
                  unitPurchasePriceGross: variant.purchasePriceGross,
                  unitPurchasePriceCurrency: variant.purchasePriceGross
                    ? variant.currency
                    : null,
                  vatRate: variant.vatRate ?? "23.00",
                  metadata: { variantId: item.id },
                };
              }),
            )
            .returning();
          const result = await reserveOrderInventoryInTx(tx, {
            accountId,
            actorId,
            actorType,
            orderId: order.id,
            items: items.map((i) => ({ ...i, orderItemId: i.id })),
          });
          if (result.warnings.length)
            throw new ConflictError("Insufficient stock");
          await tx.insert(orderStatusHistory).values({
            accountId,
            orderId: order.id,
            actorId,
            actorType,
            previousStatus: status,
            newStatus: status,
            reason: "Manual order",
          });
          return order;
        })
        .catch(mapInventoryDomainError);
    },
  };
}
