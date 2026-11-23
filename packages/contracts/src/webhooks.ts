import { Type, Static } from "@sinclair/typebox";

export const WebhookEventStatusSchema = Type.Union([
  Type.Literal("PENDING"),
  Type.Literal("PROCESSED"),
  Type.Literal("FAILED"),
  Type.Literal("IGNORED"),
]);
export type WebhookEventStatus = Static<typeof WebhookEventStatusSchema>;

export const InboundWebhookEventSchema = Type.Object({
  source: Type.String({ minLength: 1 }), // e.g. "ALLEGRO", "INPOST"
  externalEventId: Type.String({ minLength: 1 }),
  eventType: Type.String({ minLength: 1 }),
  payload: Type.Record(Type.String(), Type.Unknown()),
  signature: Type.Optional(Type.String()),
});
export type InboundWebhookEvent = Static<typeof InboundWebhookEventSchema>;
