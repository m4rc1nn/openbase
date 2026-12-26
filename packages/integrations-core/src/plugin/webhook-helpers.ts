import { createHash } from "node:crypto";
import { verifyWebhookSignature } from "@openbase/security";
import type { WebhookProviderCapability } from "./capabilities";

function getSingleHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  const value = headers[lower] ?? headers[name];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

export function createHmacWebhookCapability(options: {
  readonly signatureHeaders: readonly string[];
  readonly classifyWebhookEvent: WebhookProviderCapability["classifyWebhookEvent"];
  readonly extractEventMetadata?: WebhookProviderCapability["extractEventMetadata"];
}): WebhookProviderCapability {
  const defaultExtract: WebhookProviderCapability["extractEventMetadata"] = (
    payload,
    rawBody,
  ) => {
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
  };

  return {
    signatureHeaders: options.signatureHeaders,
    verifySignature({ rawBody, headers, secret }) {
      for (const headerName of options.signatureHeaders) {
        const signature = getSingleHeader(headers, headerName);
        if (signature) {
          return verifyWebhookSignature(rawBody, signature, secret);
        }
      }
      return false;
    },
    extractEventMetadata: options.extractEventMetadata ?? defaultExtract,
    classifyWebhookEvent: options.classifyWebhookEvent,
  };
}
