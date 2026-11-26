import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  integrations,
  outboxEvents,
  webhookEvents,
  type DbClient,
} from "@openbase/database";
import {
  verifyWebhookSignature,
  type CredentialVault,
} from "@openbase/security";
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

function getSingleHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

const PROVIDER_SIGNATURE_HEADERS: Readonly<Record<string, readonly string[]>> =
  {
    ALLEGRO: ["x-allegro-signature", "x-webhook-signature"],
    INPOST: ["x-inpost-signature", "x-webhook-signature"],
  };

function verifyHmacWithHeaders(
  headerNames: readonly string[],
): WebhookSignatureVerifier {
  return ({ rawBody, headers, secret }) => {
    for (const headerName of headerNames) {
      const signature = getSingleHeader(headers, headerName);
      if (signature) {
        return verifyWebhookSignature(rawBody, signature, secret);
      }
    }
    return false;
  };
}

const DEFAULT_VERIFIER = verifyHmacWithHeaders(["x-webhook-signature"]);

const PROVIDER_VERIFIERS: Readonly<Record<string, WebhookSignatureVerifier>> = {
  ALLEGRO: verifyHmacWithHeaders(
    PROVIDER_SIGNATURE_HEADERS.ALLEGRO ?? ["x-webhook-signature"],
  ),
  INPOST: verifyHmacWithHeaders(
    PROVIDER_SIGNATURE_HEADERS.INPOST ?? ["x-webhook-signature"],
  ),
};

function extractEventMetadata(
  payload: Record<string, unknown>,
  rawBody: Buffer | string,
): { externalEventId: string; eventType: string } {
  const rawId = payload.id ?? payload.eventId ?? payload.externalEventId;
  const externalEventId =
    typeof rawId === "string" && rawId.trim().length > 0
      ? rawId.trim()
      : createHash("sha256").update(rawBody).digest("hex");

  const rawType = payload.type ?? payload.eventType ?? payload.event;
  const eventType =
    typeof rawType === "string" && rawType.trim().length > 0
      ? rawType.trim()
      : "WEBHOOK_EVENT";

  return { externalEventId, eventType };
}

export function createDrizzleWebhooksService(
  db: DbClient,
  getVault: () => CredentialVault,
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

      const verifier =
        PROVIDER_VERIFIERS[normalizedProvider] ?? DEFAULT_VERIFIER;
      const isValidSignature = verifier({
        rawBody: input.rawBody,
        headers: input.headers,
        secret: webhookSecret,
      });

      if (!isValidSignature) {
        throw new UnauthorizedError("Invalid webhook signature.");
      }

      const { externalEventId, eventType } = extractEventMetadata(
        input.payload,
        input.rawBody,
      );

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
            integrationId: integration.id,
            accountId: integration.accountId,
            provider: normalizedProvider,
            externalEventId,
            eventType,
            payload: input.payload,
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
