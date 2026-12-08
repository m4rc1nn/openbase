import { ApplicationFailure } from "@temporalio/activity";
import { eq, integrations, webhookEvents } from "@openbase/database";
import { getActivityContext, type ActivityContext } from "./context";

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
  const { db } = context;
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
    .select({
      id: integrations.id,
      status: integrations.status,
    })
    .from(integrations)
    .where(eq(integrations.id, event.integrationId))
    .limit(1);

  if (!integration || integration.status !== "ACTIVE") {
    await db
      .update(webhookEvents)
      .set({
        status: "IGNORED",
        attempts: event.attempts + 1,
        processedAt: new Date(),
      })
      .where(eq(webhookEvents.id, event.id));
    return { ignored: true };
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
