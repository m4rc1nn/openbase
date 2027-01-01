import type { LabelFormat } from "@openbase/contracts";

export interface CourierDimensions {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg: number;
}

export interface CourierPackageInput extends CourierDimensions {
  type?: "PACKAGE" | "DOX" | "PALLET" | "OTHER";
  textOnLabel?: string;
}

export type ShipmentCreationSource =
  | "ALLEGRO_EXISTING"
  | "ALLEGRO_WZA"
  | "ERLI_EXISTING"
  | "ERLI_SHIPPING"
  | "DIRECT_COURIER";

export interface CreateCourierShipmentActivityInput {
  orderId: string;
  packageIndex?: number;
  idempotencyKey: string;
  dispatchWorkflowId?: string;
  dimensions: CourierDimensions;
  packages?: readonly CourierPackageInput[];
  courierIntegrationId?: string;
  courierProvider?: string;
  codAmount?: number;
  codCurrency?: string;
}

export interface ConfirmOrderDispatchedActivityInput {
  orderId: string;
  reason?: string;
  actorId?: string;
  actorType?: string;
}

export interface ConfirmOrderDispatchedResult {
  orderId: string;
  transitioned: boolean;
  fulfilledCount: number;
}

export interface CourierShipmentResult {
  shipmentRecordId: string;
  shipmentId: string;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  labelFormat: LabelFormat | null;
  source: ShipmentCreationSource;
  createdByOperation: boolean;
  createdShipmentIds: readonly string[];
}

export interface PersistShipmentDetailsActivityInput {
  orderId: string;
  shipment: CourierShipmentResult;
}

export interface UpdateMarketplaceFulfillmentActivityInput {
  orderId: string;
  trackingNumber: string;
  carrier: string;
  shipmentSource?: ShipmentCreationSource;
}

export interface CancelCourierShipmentActivityInput {
  orderId: string;
  shipmentId: string;
  reason?: string;
  courierIntegrationId?: string;
  courierProvider?: string;
  source?: ShipmentCreationSource;
  createdByOperation?: boolean;
  createdShipmentIds?: readonly string[];
  dispatchIdempotencyKey?: string;
}

export interface RecordCompensationFailureActivityInput {
  orderId: string;
  shipmentId: string;
  error: string;
  occurredAt: string;
}

export interface RecordShipmentDispatchFailureActivityInput {
  orderId: string;
  workflowId: string;
  errorMessage: string;
}
