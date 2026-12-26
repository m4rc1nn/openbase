import { ApplicationFailure } from "@temporalio/activity";
import { OUTBOX_WORKFLOW_MAP } from "@openbase/contracts";
import {
  and,
  desc,
  eq,
  integrations,
  isNull,
  orderSyncRuns,
  outboxEvents,
  persistShipmentTrackingProgress,
  shipments,
  webhookEvents,
} from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context";
import { withFreshIntegrationCredentials } from "./credentials";
import { persistOrdersInTx } from "./orders/persist";

export interface WebhookEventActivityInput {
  webhookEventId: string;
}

export interface LoadWebhookEventResult {
  alreadyProcessed: boolean;
  source: string;
  integrationId: string;
  eventType: string;
}

export interface MarkWebhookFailedInput {
  webhookEventId: string;
  error: string;
}

export async function loadWebhookEvent(
  context: ActivityContext,
  input: WebhookEventActivityInput,
): Promise<LoadWebhookEventResult> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in loadWebhookEvent.",
      "DatabaseUnavailableError",
    );
  }

  const [event] = await db
    .select({
      id: webhookEvents.id,
      source: webhookEvents.source,
      integrationId: webhookEvents.integrationId,
      eventType: webhookEvents.eventType,
      status: webhookEvents.status,
    })
    .from(webhookEvents)
    .where(eq(webhookEvents.id, input.webhookEventId))
    .limit(1);

  if (!event) {
    throw ApplicationFailure.nonRetryable(
      `Webhook event '${input.webhookEventId}' was not found.`,
      "WebhookEventNotFoundError",
    );
  }

  return {
    alreadyProcessed: event.status === "PROCESSED",
    source: event.source,
    integrationId: event.integrationId,
    eventType: event.eventType,
  };
}

export async function processWebhookEvent(
  context: ActivityContext,
  input: WebhookEventActivityInput,
): Promise<{ ignored: boolean }> {
  const { db, vault, registry } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in processWebhookEvent.",
      "DatabaseUnavailableError",
    );
  }

  const [event] = await db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, input.webhookEventId))
    .limit(1);

  if (!event) {
    throw ApplicationFailure.nonRetryable(
      `Webhook event '${input.webhookEventId}' was not found.`,
      "WebhookEventNotFoundError",
    );
  }

  if (event.status === "PROCESSED") {
    return { ignored: false };
  }

  const [integration] = await db
    .select()
    .from(integrations)
    .where(eq(integrations.id, event.integrationId))
    .limit(1);

  const now = new Date();
  const markIgnored = async (): Promise<{ ignored: boolean }> => {
    await db
      .update(webhookEvents)
      .set({
        status: "IGNORED",
        attempts: event.attempts + 1,
        processedAt: now,
      })
      .where(eq(webhookEvents.id, event.id));
    return { ignored: true };
  };

  if (!integration || integration.status !== "ACTIVE") {
    return markIgnored();
  }

  const plugin = registry.getPlugin(event.source);
  if (!plugin?.webhooks) {
    return markIgnored();
  }

  const action = plugin.webhooks.classifyWebhookEvent({
    eventType: event.eventType,
    payload: event.payload,
  });

  if (action.kind === "IGNORE") {
    return markIgnored();
  }

  if (action.kind === "SYNC_ORDER") {
    const fetchOrderById = plugin.marketplaceExtras?.fetchOrderById;
    if (action.externalOrderId && fetchOrderById && vault) {
      const externalOrderId = action.externalOrderId;
      const orderPayload = await withFreshIntegrationCredentials(
        db,
        vault,
        integration,
        (credentials) => fetchOrderById(credentials, externalOrderId),
        { registry },
      );
      await db.transaction(async (tx) => {
        await persistOrdersInTx(tx, [orderPayload]);
      });
    } else {
      await db.transaction(async (tx) => {
        const [run] = await tx
          .insert(orderSyncRuns)
          .values({
            accountId: integration.accountId,
            integrationId: integration.id,
            triggerSource: "MANUAL",
            status: "PENDING",
          })
          .returning({ id: orderSyncRuns.id });

        if (!run) {
          throw new Error("Failed to enqueue webhook order sync run.");
        }

        await tx
          .insert(outboxEvents)
          .values({
            accountId: integration.accountId,
            eventType: OUTBOX_WORKFLOW_MAP.syncOrdersWorkflow,
            aggregateType: "order_sync_run",
            aggregateId: run.id,
            deduplicationKey: `webhook-sync-orders:${event.id}`,
            payload: {
              integrationId: integration.id,
              syncRunId: run.id,
            },
          })
          .onConflictDoNothing();
      });
    }
  } else if (action.kind === "SYNC_OFFER") {
    await db
      .insert(outboxEvents)
      .values({
        accountId: integration.accountId,
        eventType: OUTBOX_WORKFLOW_MAP.syncMarketplaceOffersWorkflow,
        aggregateType: "integration",
        aggregateId: integration.id,
        deduplicationKey: `webhook-sync-offers:${event.id}`,
        payload: {
          integrationId: integration.id,
        },
      })
      .onConflictDoNothing();
  } else if (action.kind === "UPDATE_TRACKING") {
    const courierAdapter = plugin.courierAdapter;
    if (action.trackingNumber && courierAdapter && vault) {
      const trackingNumber = action.trackingNumber;
      const [shipmentRow] = await db
        .select()
        .from(shipments)
        .where(
          and(
            eq(shipments.accountId, integration.accountId),
            eq(shipments.trackingNumber, trackingNumber),
            isNull(shipments.cancelledAt),
          ),
        )
        .orderBy(desc(shipments.createdAt))
        .limit(1);

      if (shipmentRow) {
        const status = await withFreshIntegrationCredentials(
          db,
          vault,
          integration,
          (credentials) =>
            courierAdapter.getTrackingStatus(credentials, trackingNumber),
          { registry },
        );
        await persistShipmentTrackingProgress(db, {
          accountId: integration.accountId,
          shipmentId: shipmentRow.id,
          orderId: shipmentRow.orderId,
          currentShipmentStatus: shipmentRow.status,
          trackingCode: status.status,
          isDelivered: status.isDelivered,
          actorId: "webhook-tracking-sync",
          actorType: "WORKFLOW",
        });
      }
    }
  }

  await db
    .update(webhookEvents)
    .set({
      attempts: event.attempts + 1,
    })
    .where(eq(webhookEvents.id, event.id));
  return { ignored: false };
}

export async function markWebhookProcessed(
  context: ActivityContext,
  input: WebhookEventActivityInput,
): Promise<void> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in markWebhookProcessed.",
      "DatabaseUnavailableError",
    );
  }

  await db
    .update(webhookEvents)
    .set({
      status: "PROCESSED",
      lastError: null,
      processedAt: new Date(),
    })
    .where(eq(webhookEvents.id, input.webhookEventId));
}

export async function markWebhookFailed(
  context: ActivityContext,
  input: MarkWebhookFailedInput,
): Promise<void> {
  const { db } = context;
  if (!db) {
    return;
  }

  await db
    .update(webhookEvents)
    .set({
      status: "FAILED",
      lastError: input.error,
    })
    .where(eq(webhookEvents.id, input.webhookEventId));
}

export async function loadWebhookEventActivity(
  input: WebhookEventActivityInput,
): Promise<LoadWebhookEventResult> {
  return loadWebhookEvent(getActivityContext(), input);
}

export async function processWebhookEventActivity(
  input: WebhookEventActivityInput,
): Promise<{ ignored: boolean }> {
  return processWebhookEvent(getActivityContext(), input);
}

export async function markWebhookProcessedActivity(
  input: WebhookEventActivityInput,
): Promise<void> {
  return markWebhookProcessed(getActivityContext(), input);
}

export async function markWebhookFailedActivity(
  input: MarkWebhookFailedInput,
): Promise<void> {
  return markWebhookFailed(getActivityContext(), input);
}
