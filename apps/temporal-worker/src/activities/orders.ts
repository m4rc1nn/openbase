import { ApplicationFailure } from "@temporalio/activity";
import type { CreateOrderRequest } from "@openbase/contracts";
import { eq, integrations, orders, orderItems } from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context";
import { resolveIntegrationRuntimeCredentials } from "./credentials";

export interface FetchMarketplaceOrdersActivityInput {
  integrationId: string;
  sinceIso?: string;
  cursor?: string;
}

export interface FetchMarketplaceOrdersActivityOutput {
  orders: CreateOrderRequest[];
  nextCursor?: string;
}

export interface PersistOrdersActivityInput {
  integrationId: string;
  orders: CreateOrderRequest[];
}

export interface PersistOrdersActivityOutput {
  persistedCount: number;
  insertedIds: string[];
}

export async function fetchMarketplaceOrders(
  context: ActivityContext,
  input: FetchMarketplaceOrdersActivityInput,
): Promise<FetchMarketplaceOrdersActivityOutput> {
  const { db, vault, registry } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (!vault) {
    throw ApplicationFailure.nonRetryable(
      "Credential vault is not configured in activity context.",
      "VaultUnavailableError",
    );
  }

  if (!registry) {
    throw ApplicationFailure.nonRetryable(
      "Integration registry is not available in activity context.",
      "RegistryUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' was not found.`,
      "NotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active (current status: ${integration.status}).`,
      "InactiveIntegrationError",
    );
  }

  const decrypted = resolveIntegrationRuntimeCredentials(vault, integration);

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace provider '${integration.provider}' is not supported.`,
      "UnsupportedProviderError",
    );
  }

  const since = input.sinceIso
    ? new Date(input.sinceIso)
    : new Date(Date.now() - 24 * 60 * 60 * 1000);

  const result = await adapter.fetchOrders(decrypted, since, input.cursor);

  return {
    orders: result.orders,
    nextCursor: result.nextCursor,
  };
}

export async function persistOrders(
  context: ActivityContext,
  input: PersistOrdersActivityInput,
): Promise<PersistOrdersActivityOutput> {
  const { db } = context;

  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database client is not available in activity context.",
      "DatabaseUnavailableError",
    );
  }

  if (input.orders.length === 0) {
    return { persistedCount: 0, insertedIds: [] };
  }

  const insertedIds: string[] = [];

  await db.transaction(async (tx) => {
    for (const order of input.orders) {
      const [upserted] = await tx
        .insert(orders)
        .values({
          accountId: order.accountId,
          integrationId: order.integrationId,
          externalOrderId: order.externalOrderId,
          status: order.status,
          paymentStatus: order.paymentStatus,
          customerName: order.customerName,
          customerEmail: order.customerEmail,
          customerPhone: order.customerPhone || null,
          deliveryAddress: order.deliveryAddress,
          invoiceAddress: order.invoiceAddress || null,
          pickupPointId: order.pickupPointId || null,
          totalGross: String(order.totalGross),
          currency: order.currency || "PLN",
          metadata: order.metadata || {},
          externalCreatedAt: order.externalCreatedAt
            ? new Date(order.externalCreatedAt)
            : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [orders.integrationId, orders.externalOrderId],
          set: {
            status: order.status,
            paymentStatus: order.paymentStatus,
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            customerPhone: order.customerPhone || null,
            deliveryAddress: order.deliveryAddress,
            invoiceAddress: order.invoiceAddress || null,
            pickupPointId: order.pickupPointId || null,
            totalGross: String(order.totalGross),
            currency: order.currency || "PLN",
            metadata: order.metadata || {},
            updatedAt: new Date(),
          },
        })
        .returning({ id: orders.id });

      if (!upserted) {
        continue;
      }

      insertedIds.push(upserted.id);

      await tx.delete(orderItems).where(eq(orderItems.orderId, upserted.id));

      if (order.items && order.items.length > 0) {
        await tx.insert(orderItems).values(
          order.items.map((item) => ({
            orderId: upserted.id,
            sku: item.sku,
            ean: item.ean || null,
            name: item.name,
            quantity: item.quantity,
            unitPriceGross: String(item.unitPriceGross),
            vatRate: String(item.vatRate ?? "23.00"),
            metadata: item.metadata || {},
          })),
        );
      }
    }

    const now = new Date();
    await tx
      .update(integrations)
      .set({
        lastSyncAt: now,
        updatedAt: now,
      })
      .where(eq(integrations.id, input.integrationId));
  });

  return {
    persistedCount: insertedIds.length,
    insertedIds,
  };
}

export async function fetchMarketplaceOrdersActivity(
  input: FetchMarketplaceOrdersActivityInput,
): Promise<FetchMarketplaceOrdersActivityOutput> {
  const context = getActivityContext();
  return fetchMarketplaceOrders(context, input);
}

export async function persistOrdersActivity(
  input: PersistOrdersActivityInput,
): Promise<PersistOrdersActivityOutput> {
  const context = getActivityContext();
  return persistOrders(context, input);
}
