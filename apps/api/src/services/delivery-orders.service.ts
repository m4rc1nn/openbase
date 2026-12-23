import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  deliveryOrderItems,
  deliveryOrders,
  productVariants,
  products,
  type DbClient,
} from "@openbase/database";
import type { AuthContext } from "@openbase/authorization";
import type { CreateDeliveryOrder, DeliveryOrder } from "@openbase/contracts";
import {
  NotFoundError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

export interface DeliveryOrdersService {
  list(auth: AuthContext): Promise<{ data: DeliveryOrder[] }>;
  get(auth: AuthContext, id: string): Promise<DeliveryOrder>;
  create(
    auth: AuthContext,
    input: CreateDeliveryOrder,
    actor?: string,
  ): Promise<DeliveryOrder>;
}

export function createDrizzleDeliveryOrdersService(
  db: DbClient,
): DeliveryOrdersService {
  async function loadOrders(
    accountId: string,
    id?: string,
  ): Promise<DeliveryOrder[]> {
    const documents = await db
      .select()
      .from(deliveryOrders)
      .where(
        and(
          eq(deliveryOrders.accountId, accountId),
          isNull(deliveryOrders.deletedAt),
          id ? eq(deliveryOrders.id, id) : undefined,
        ),
      )
      .orderBy(desc(deliveryOrders.createdAt), desc(deliveryOrders.id))
      .limit(id ? 1 : 200);
    if (!documents.length) return [];
    const rows = await db
      .select({
        sourceId: deliveryOrderItems.deliveryOrderId,
        id: deliveryOrderItems.id,
        variantId: productVariants.id,
        productId: products.id,
        productName: products.name,
        variantName: productVariants.name,
        sku: productVariants.sku,
        quantity: deliveryOrderItems.quantity,
        receivedQuantity: deliveryOrderItems.receivedQuantity,
      })
      .from(deliveryOrderItems)
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.accountId, deliveryOrderItems.accountId),
          eq(productVariants.id, deliveryOrderItems.variantId),
        ),
      )
      .innerJoin(
        products,
        and(
          eq(products.accountId, productVariants.accountId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          eq(deliveryOrderItems.accountId, accountId),
          inArray(
            deliveryOrderItems.deliveryOrderId,
            documents.map((doc) => doc.id),
          ),
        ),
      )
      .orderBy(
        asc(deliveryOrderItems.sortOrder),
        asc(deliveryOrderItems.createdAt),
      );
    const grouped = new Map<string, DeliveryOrder["items"]>();
    for (const { sourceId, ...row } of rows) {
      const items = grouped.get(sourceId) ?? [];
      items.push({
        ...row,
        remainingQuantity: Math.max(0, row.quantity - row.receivedQuantity),
      });
      grouped.set(sourceId, items);
    }
    return documents.map((order) => {
      const items = grouped.get(order.id) ?? [];
      const status = items.every((item) => item.remainingQuantity === 0)
        ? "RECEIVED"
        : items.some((item) => item.receivedQuantity > 0)
          ? "PARTIALLY_RECEIVED"
          : "OPEN";
      return {
        id: order.id,
        number: order.number,
        supplierName: order.supplierName,
        expectedAt: order.expectedAt?.toISOString() ?? null,
        notes: order.notes,
        status,
        items,
        createdAt: order.createdAt.toISOString(),
      };
    });
  }
  async function getOrder(accountId: string, id: string) {
    const [order] = await loadOrders(accountId, id);
    if (!order) throw new NotFoundError("Delivery order was not found.");
    return order;
  }
  return {
    get: (auth, id) => getOrder(auth.accountId, id),
    async list(auth) {
      return { data: await loadOrders(auth.accountId) };
    },
    async create(auth, input, actor) {
      if (!input.items.length)
        throw new UnprocessableEntityError("Add at least one product.");
      const id = await db.transaction(async (tx) => {
        const ids = [...new Set(input.items.map((item) => item.variantId))];
        const found = await tx
          .select({ id: productVariants.id })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.accountId, productVariants.accountId),
              eq(products.id, productVariants.productId),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, auth.accountId),
              inArray(productVariants.id, ids),
              isNull(products.deletedAt),
            ),
          );
        if (found.length !== ids.length)
          throw new UnprocessableEntityError(
            "One or more selected products are no longer available.",
          );
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${auth.accountId}), hashtext('delivery-order-number'))`,
        );
        const year = new Date().getUTCFullYear();
        const prefix = `ZD/${year}/`;
        const [last] = await tx
          .select({ number: deliveryOrders.number })
          .from(deliveryOrders)
          .where(
            and(
              eq(deliveryOrders.accountId, auth.accountId),
              sql`${deliveryOrders.number} LIKE ${prefix + "%"}`,
            ),
          )
          .orderBy(
            desc(sql`length(${deliveryOrders.number})`),
            desc(deliveryOrders.number),
          )
          .limit(1);
        const next = last ? Number(last.number.slice(prefix.length)) + 1 : 1;
        const number = `${prefix}${String(next).padStart(4, "0")}`;
        const [created] = await tx
          .insert(deliveryOrders)
          .values({
            accountId: auth.accountId,
            number,
            supplierName: input.supplierName?.trim() || null,
            expectedAt: input.expectedAt ? new Date(input.expectedAt) : null,
            notes: input.notes?.trim() || null,
            createdByUserId: actor ?? null,
          })
          .returning({ id: deliveryOrders.id });
        if (!created)
          throw new Error("Delivery order insert did not return an ID.");
        await tx.insert(deliveryOrderItems).values(
          input.items.map((item, index) => ({
            accountId: auth.accountId,
            deliveryOrderId: created.id,
            variantId: item.variantId,
            quantity: item.quantity,
            sortOrder: index,
          })),
        );
        return created.id;
      });
      return getOrder(auth.accountId, id);
    },
  };
}
