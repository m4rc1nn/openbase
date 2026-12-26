import { and, eq } from "drizzle-orm";
import {
  integrations,
  outboxEvents,
  webhookEvents,
  type DbClient,
} from "@openbase/database";
import {
  createHmacWebhookCapability,
  defaultRegistry,
  type IntegrationRegistry,
} from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";
import type { WebhookAckResponse } from "@openbase/contracts";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "../lib/errors/domain-errors";

export interface IngestWebhookInput {
  provider: string;
  integrationId: string;
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
  payload: Record<string, unknown>;
}

export interface WebhooksService {
  ingestWebhook(input: IngestWebhookInput): Promise<WebhookAckResponse>;
}

export type WebhookSignatureVerifier = (options: {
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
  secret: string;
}) => boolean;

const DEFAULT_WEBHOOK_CAPABILITY = createHmacWebhookCapability({
  signatureHeaders: ["x-webhook-signature"],
  classifyWebhookEvent: (event) => ({
    kind: "IGNORE",
    reason: `No webhook plugin registered for event '${event.eventType}'.`,
  }),
});

export function createDrizzleWebhooksService(
  db: DbClient,
  getVault: () => CredentialVault,
  registry: IntegrationRegistry = defaultRegistry,
): WebhooksService {
  return {
    async ingestWebhook(
      input: IngestWebhookInput,
    ): Promise<WebhookAckResponse> {
      const normalizedProvider = input.provider.trim().toUpperCase();
      if (!normalizedProvider) {
        throw new BadRequestError("Webhook provider is required.");
      }

      const [integration] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, input.integrationId),
            eq(integrations.provider, normalizedProvider),
          ),
        )
        .limit(1);

      if (!integration) {
        throw new NotFoundError(
          `Integration '${input.integrationId}' for provider '${normalizedProvider}' was not found.`,
        );
      }

      if (integration.status !== "ACTIVE") {
        throw new UnprocessableEntityError(
          `Integration '${input.integrationId}' is not active.`,
        );
      }

      const decrypted = getVault().decrypt(integration.encryptedCredentials);
      const webhookSecret = decrypted.webhookSecret;
      if (typeof webhookSecret !== "string" || webhookSecret.length === 0) {
        throw new UnauthorizedError(
          "Integration does not have a configured webhook signing secret.",
        );
      }

      const webhookCapability =
        registry.getPlugin(normalizedProvider)?.webhooks ??
        DEFAULT_WEBHOOK_CAPABILITY;
      const isValidSignature = webhookCapability.verifySignature({
        rawBody: input.rawBody,
        headers: input.headers,
        secret: webhookSecret,
      });

      if (!isValidSignature) {
        throw new UnauthorizedError("Invalid webhook signature.");
      }

      const { externalEventId, eventType } =
        webhookCapability.extractEventMetadata(input.payload, input.rawBody);

      return db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(webhookEvents)
          .values({
            source: normalizedProvider,
            integrationId: integration.id,
            externalEventId,
            eventType,
            payload: input.payload,
            status: "PENDING",
          })
          .onConflictDoNothing({
            target: [
              webhookEvents.source,
              webhookEvents.integrationId,
              webhookEvents.externalEventId,
            ],
          })
          .returning({
            id: webhookEvents.id,
          });

        if (!inserted) {
          return {
            accepted: true,
            deduplicated: true,
            eventId: null,
          };
        }

        await tx.insert(outboxEvents).values({
          accountId: integration.accountId,
          eventType: "processWebhookWorkflow",
          aggregateType: "webhook_event",
          aggregateId: inserted.id,
          deduplicationKey: `webhook:${normalizedProvider}:${integration.id}:${externalEventId}`,
          payload: {
            webhookEventId: inserted.id,
          },
        });

        return {
          accepted: true,
          deduplicated: false,
          eventId: inserted.id,
        };
      });
    },
  };
}
