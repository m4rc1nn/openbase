import { Type, type Static } from "@sinclair/typebox";

export const WEBHOOK_STATUSES = [
  "PENDING",
  "PROCESSED",
  "FAILED",
  "IGNORED",
] as const;
export enum WebhookEventStatus {
  PENDING = "PENDING",
  PROCESSED = "PROCESSED",
  FAILED = "FAILED",
  IGNORED = "IGNORED",
}
export const WebhookEventStatusSchema = Type.Enum(WebhookEventStatus);

export const InboundWebhookEventSchema = Type.Object(
  {
    source: Type.String({ minLength: 1 }),
    externalEventId: Type.String({ minLength: 1 }),
    eventType: Type.String({ minLength: 1 }),
    payload: Type.Record(Type.String(), Type.Unknown()),
    signature: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type InboundWebhookEvent = Static<typeof InboundWebhookEventSchema>;

export const WebhookParamsSchema = Type.Object(
  {
    provider: Type.String({ minLength: 1, maxLength: 64 }),
    integrationId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type WebhookParams = Static<typeof WebhookParamsSchema>;

export const WebhookAckResponseSchema = Type.Object(
  {
    accepted: Type.Literal(true),
    deduplicated: Type.Boolean(),
    eventId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
  },
  { additionalProperties: false },
);
export type WebhookAckResponse = Static<typeof WebhookAckResponseSchema>;
