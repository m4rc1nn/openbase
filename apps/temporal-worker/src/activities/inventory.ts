import { ApplicationFailure, Context } from "@temporalio/activity";
import { eq, integrations } from "@openbase/database";
import { isRecord } from "@openbase/integrations-core";
import { getActivityContext, type ActivityContext } from "./context";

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

function extractInventoryVersions(
  config: Record<string, unknown>,
): Record<string, number> {
  const versions: Record<string, number> = {};
  const raw = config.inventoryVersions;
  if (!isRecord(raw)) {
    return versions;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number") {
      versions[key] = value;
    }
  }
  return versions;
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

  const decrypted = vault.decrypt(integration.encryptedCredentials);
  decrypted.accountId = integration.accountId;
  decrypted.integrationId = integration.id;

  const adapter = registry.getMarketplace(integration.provider);
  if (!adapter) {
    throw ApplicationFailure.nonRetryable(
      `Marketplace adapter '${integration.provider}' not registered.`,
      "UnsupportedMarketplaceError",
    );
  }

  const config = isRecord(integration.config) ? integration.config : {};
  const knownVersions = extractInventoryVersions(config);

  const validItems: Array<{ sku: string; stock: number }> = [];
  let skippedCount = 0;

  for (let i = 0; i < input.items.length; i += 1) {
    try {
      Context.current().heartbeat(i);
    } catch {
      // Heartbeat throws when invoked directly in unit tests outside Temporal runtime.
    }

    const item = input.items[i];
    if (!item) {
      continue;
    }
    const previousVersion = knownVersions[item.sku] ?? -1;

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
