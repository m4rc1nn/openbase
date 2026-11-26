import { Type, type Static } from "@sinclair/typebox";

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
