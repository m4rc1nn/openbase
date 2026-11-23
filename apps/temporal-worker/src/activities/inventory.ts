import { ApplicationFailure, Context } from "@temporalio/activity";
import type { EncryptedCredentialsDto } from "@openbase/contracts";
import { eq, integrations } from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context.js";

export interface InventoryStockItem {
  sku: string;
  stock: number;
  version: number;
}

export interface PushInventoryStockActivityInput {
  integrationId: string;
  items: InventoryStockItem[];
}

export interface PushInventoryStockActivityOutput {
  pushedCount: number;
  skippedCount: number;
}

export async function pushInventoryStock(
  context: ActivityContext,
  input: PushInventoryStockActivityInput,
): Promise<PushInventoryStockActivityOutput> {
  const { db, vault, registry } = context;

  if (!db || !vault || !registry) {
    throw ApplicationFailure.nonRetryable(
      "Context services unavailable in pushInventoryStock.",
      "ContextUnavailableError",
    );
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, input.integrationId));

  if (!integration) {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' not found.`,
      "IntegrationNotFoundError",
    );
  }

  if (integration.status !== "ACTIVE") {
    throw ApplicationFailure.nonRetryable(
      `Integration '${input.integrationId}' is not active.`,
      "InactiveIntegrationError",
    );
  }

  const decrypted = vault.decrypt(
    integration.encryptedCredentials as EncryptedCredentialsDto,
  );
  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  const config = (integration.config as Record<string, unknown>) || {};
  const knownVersions =
    (config.inventoryVersions as Record<string, number>) || {};

  const validItems: Array<{ sku: string; stock: number }> = [];
  let skippedCount = 0;

  for (let i = 0; i < input.items.length; i += 1) {
    // Send heartbeat for long-running batches
    try {
      Context.current().heartbeat(i);
    } catch {
      // Ignore heartbeat errors outside active Temporal activity context (e.g. unit tests)
    }

    const item = input.items[i];
    if (!item) {
      continue;
    }
    const previousVersion = knownVersions[item.sku] ?? -1;

    // Monotonic guard: reject out-of-order stale stock updates
    if (item.version <= previousVersion) {
      skippedCount += 1;
      continue;
    }

    validItems.push({
      sku: item.sku,
      stock: item.stock,
    });
    knownVersions[item.sku] = item.version;
  }

  if (validItems.length > 0) {
    await adapter.syncInventory(decrypted, validItems);

    await db
      .update(integrations)
      .set({
        config: {
          ...config,
          inventoryVersions: knownVersions,
        },
        updatedAt: new Date(),
      })
      .where(eq(integrations.id, integration.id));
  }

  return {
    pushedCount: validItems.length,
    skippedCount,
  };
}

export async function pushInventoryStockActivity(
  input: PushInventoryStockActivityInput,
): Promise<PushInventoryStockActivityOutput> {
  const context = getActivityContext();
  return pushInventoryStock(context, input);
}
