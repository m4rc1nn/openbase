export const OUTBOX_WORKFLOW_MAP = {
  fulfillOrderWorkflow: "fulfillOrderWorkflow",
  processWebhookWorkflow: "processWebhookWorkflow",
  deactivateIntegrationWorkflow: "deactivateIntegrationWorkflow",
  orderStatusChanged: "orderStatusChangedWorkflow",
  syncOrdersWorkflow: "syncOrdersWorkflow",
  syncInventoryWorkflow: "syncInventoryWorkflow",
  importOffersWorkflow: "importOffersWorkflow",
  syncMarketplaceOffersWorkflow: "syncMarketplaceOffersWorkflow",
} as const;

export type OutboxEventType = keyof typeof OUTBOX_WORKFLOW_MAP;
export type MappedWorkflowType = (typeof OUTBOX_WORKFLOW_MAP)[OutboxEventType];

export const OUTBOX_EVENT_TYPES: readonly OutboxEventType[] = [
  "fulfillOrderWorkflow",
  "processWebhookWorkflow",
  "deactivateIntegrationWorkflow",
  "orderStatusChanged",
  "syncOrdersWorkflow",
  "syncInventoryWorkflow",
  "importOffersWorkflow",
  "syncMarketplaceOffersWorkflow",
];

const OUTBOX_EVENT_TYPE_SET: ReadonlySet<unknown> = new Set(OUTBOX_EVENT_TYPES);

export function isOutboxEventType(value: unknown): value is OutboxEventType {
  return OUTBOX_EVENT_TYPE_SET.has(value);
}

export function resolveWorkflowForOutboxEvent(
  eventType: string,
): MappedWorkflowType | undefined {
  if (!isOutboxEventType(eventType)) {
    return undefined;
  }
  return OUTBOX_WORKFLOW_MAP[eventType];
}

export type OrderStatusChangeOrigin = "OPENBASE" | "WEBHOOK" | "SYNC";
