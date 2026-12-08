import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface ProcessWebhookInput {
  webhookEventId: string;
}

export interface ProcessWebhookResult {
  webhookEventId: string;
  status: "PROCESSED" | "ALREADY_PROCESSED" | "IGNORED";
}

const {
  loadWebhookEventActivity,
  processWebhookEventActivity,
  markWebhookProcessedActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 4,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "WebhookEventNotFoundError",
      "DatabaseUnavailableError",
    ],
  },
});

const { markWebhookFailedActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: {
    maximumAttempts: 2,
  },
});

export async function processWebhookWorkflow(
  input: ProcessWebhookInput,
): Promise<ProcessWebhookResult> {
  const loaded = await loadWebhookEventActivity({
    webhookEventId: input.webhookEventId,
  });

  if (loaded.alreadyProcessed) {
    return {
      webhookEventId: input.webhookEventId,
      status: "ALREADY_PROCESSED",
    };
  }

  try {
    const processResult = await processWebhookEventActivity({
      webhookEventId: input.webhookEventId,
    });

    if (processResult?.ignored) {
      return {
        webhookEventId: input.webhookEventId,
        status: "IGNORED",
      };
    }

    await markWebhookProcessedActivity({
      webhookEventId: input.webhookEventId,
    });

    return {
      webhookEventId: input.webhookEventId,
      status: "PROCESSED",
    };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : "Unknown webhook processing error";
    await markWebhookFailedActivity({
      webhookEventId: input.webhookEventId,
      error: errorMessage,
    });
    throw err;
  }
}
