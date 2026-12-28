import type {
  CreateShipmentPayload,
  LabelFormat,
  PickupPoint,
  ShipmentResult,
  TrackingStatus,
} from "@openbase/contracts";

export interface SearchPickupPointsParams {
  countryCode: string;
  latitude?: number;
  longitude?: number;
  query?: string;
}

export interface CourierAdapter {
  readonly id: string;
  readonly name: string;
  readonly supportedFormats: LabelFormat[];
  readonly trackingBatchSize?: number;

  validateCredentials(credentials: Record<string, unknown>): Promise<boolean>;

  searchPickupPoints(
    credentials: Record<string, unknown>,
    params: SearchPickupPointsParams,
  ): Promise<PickupPoint[]>;

  createShipment(
    credentials: Record<string, unknown>,
    payload: CreateShipmentPayload,
  ): Promise<ShipmentResult>;

  cancelShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<void>;

  getTrackingStatus(
    credentials: Record<string, unknown>,
    trackingNumber: string,
  ): Promise<TrackingStatus>;

  getBatchTrackingStatus?(
    credentials: Record<string, unknown>,
    carrierId: string,
    waybills: readonly string[],
  ): Promise<ReadonlyMap<string, TrackingStatus>>;

  downloadLabel?(
    credentials: Record<string, unknown>,
    shipmentId: string,
    format?: LabelFormat,
  ): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }>;

  destroy?(): void;
}
