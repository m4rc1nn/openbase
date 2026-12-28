import type { SkuMappingPolicy } from "./import-runs";
import type { OrderStatus } from "./orders";
import type { ShipmentPackageType } from "./shipments";

export const OUTBOX_STATUSES = [
  "PENDING",
  "PROCESSING",
  "PROCESSED",
  "FAILED",
] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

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

export const OUTBOX_EVENT_TYPES = [
  "fulfillOrderWorkflow",
  "processWebhookWorkflow",
  "deactivateIntegrationWorkflow",
  "orderStatusChanged",
  "syncOrdersWorkflow",
  "syncInventoryWorkflow",
  "importOffersWorkflow",
  "syncMarketplaceOffersWorkflow",
] as const satisfies readonly OutboxEventType[];

const OUTBOX_EVENT_TYPE_SET: ReadonlySet<string> = new Set(OUTBOX_EVENT_TYPES);

export function isOutboxEventType(value: string): value is OutboxEventType {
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

export interface FulfillOrderPackagePayload {
  readonly type: ShipmentPackageType;
  readonly weightKg: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly lengthMm: number;
  readonly textOnLabel?: string;
}

export interface FulfillOrderWorkflowArg {
  readonly orderId: string;
  readonly courierIntegrationId?: string;
  readonly courierProvider?: string;
  readonly dimensions: {
    readonly weightKg: number;
    readonly widthMm: number;
    readonly heightMm: number;
    readonly lengthMm: number;
  };
  readonly packages?: readonly FulfillOrderPackagePayload[];
  readonly codAmount?: number;
  readonly codCurrency?: string;
}

export interface OutboxPayloadByEventType {
  readonly fulfillOrderWorkflow: {
    readonly workflowType: "fulfillOrderWorkflow";
    readonly requestHash: string;
    readonly courierIntegrationId: string | null;
    readonly args: readonly [FulfillOrderWorkflowArg];
    readonly taskQueue?: string;
  };
  readonly processWebhookWorkflow: {
    readonly webhookEventId: string;
    readonly taskQueue?: string;
  };
  readonly deactivateIntegrationWorkflow: {
    readonly integrationId: string;
    readonly accountId?: string;
    readonly provider?: string;
    readonly deactivatedAt?: string;
    readonly taskQueue?: string;
  };
  readonly orderStatusChanged: {
    readonly orderId: string;
    readonly accountId?: string;
    readonly integrationId?: string;
    readonly previousStatus: OrderStatus;
    readonly newStatus: OrderStatus;
    readonly origin: OrderStatusChangeOrigin;
    readonly correlationId?: string | null;
    readonly taskQueue?: string;
  };
  readonly syncOrdersWorkflow: {
    readonly integrationId: string;
    readonly syncRunId: string;
    readonly sinceIso?: string;
    readonly taskQueue?: string;
  };
  readonly syncInventoryWorkflow: {
    readonly integrationId: string;
    readonly listingId: string;
    readonly variantId?: string;
    readonly requestedRevision: number;
    readonly taskQueue?: string;
  };
  readonly importOffersWorkflow: {
    readonly integrationId: string;
    readonly importRunId: string;
    readonly importInitialStock?: boolean;
    readonly skuMappingPolicy?: SkuMappingPolicy;
    readonly taskQueue?: string;
  };
  readonly syncMarketplaceOffersWorkflow: {
    readonly integrationId: string;
    readonly syncRunId?: string;
    readonly ensureSchedule?: boolean;
    readonly taskQueue?: string;
  };
}

export type OutboxEventPayload =
  OutboxPayloadByEventType[keyof OutboxPayloadByEventType];
