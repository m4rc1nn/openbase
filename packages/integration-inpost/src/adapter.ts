import {
  LabelFormat,
  type CreateShipmentPayload,
  type PickupPoint,
  type ShipmentResult,
  type TrackingStatus,
} from "@openbase/contracts";
import {
  ClientPool,
  type CourierAdapter,
  type SearchPickupPointsParams,
} from "@openbase/integrations-core";
import { InPostClient } from "./client/index";
import {
  inPostCredentialsValidator,
  type InPostCredentials,
} from "./schemas/index";
import {
  mapInPostPointToPickupPoint,
  mapCreateShipmentToInPostRequest,
  mapInPostTrackingToStatus,
} from "./mappers/index";

export class InPostCourierAdapter implements CourierAdapter {
  readonly id = "INPOST";
  readonly name = "InPost Paczkomaty / Kurier";
  readonly supportedFormats: LabelFormat[] = [
    LabelFormat.PDF,
    LabelFormat.ZPL,
    LabelFormat.EPL,
  ];

  private readonly pool: ClientPool<InPostClient, InPostCredentials>;

  constructor(options?: { fetcher?: typeof fetch }) {
    this.pool = new ClientPool<InPostClient, InPostCredentials>({
      create: (credentials) =>
        new InPostClient({
          token: credentials.token,
          organizationId: credentials.organizationId,
          baseUrl: credentials.baseUrl,
          fetcher: options?.fetcher,
        }),
      getKey: (credentials) =>
        `${credentials.baseUrl || "default"}:${credentials.organizationId}`,
    });
  }

  private getClient(validated: InPostCredentials): InPostClient {
    const client = this.pool.get(validated);
    client.base.setToken(validated.token);
    return client;
  }

  async validateCredentials(
    credentials: Record<string, unknown>,
  ): Promise<boolean> {
    return inPostCredentialsValidator.check(credentials);
  }

  async searchPickupPoints(
    credentials: Record<string, unknown>,
    params: SearchPickupPointsParams,
  ): Promise<PickupPoint[]> {
    const validated = inPostCredentialsValidator.parse(
      credentials,
      "InPost credentials",
    );
    const client = this.getClient(validated);

    const response = await client.points.searchPoints({
      query: params.query,
      latitude: params.latitude,
      longitude: params.longitude,
    });

    return response.items.map(mapInPostPointToPickupPoint);
  }

  async createShipment(
    credentials: Record<string, unknown>,
    payload: CreateShipmentPayload,
  ): Promise<ShipmentResult> {
    const validated = inPostCredentialsValidator.parse(
      credentials,
      "InPost credentials",
    );
    const client = this.getClient(validated);

    const inpostRequest = mapCreateShipmentToInPostRequest(payload);
    const shipmentResponse =
      await client.shipments.createShipment(inpostRequest);

    return {
      shipmentId: shipmentResponse.id.toString(),
      trackingNumber: shipmentResponse.tracking_number,
      trackingUrl: `https://inpost.pl/sledzenie-przesylek?number=${shipmentResponse.tracking_number}`,
      labelFormat: LabelFormat.PDF,
    };
  }

  async cancelShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<void> {
    const validated = inPostCredentialsValidator.parse(
      credentials,
      "InPost credentials",
    );
    const client = this.getClient(validated);
    await client.shipments.cancelShipment(shipmentId);
  }

  async getTrackingStatus(
    credentials: Record<string, unknown>,
    trackingNumber: string,
  ): Promise<TrackingStatus> {
    const validated = inPostCredentialsValidator.parse(
      credentials,
      "InPost credentials",
    );
    const client = this.getClient(validated);
    const response = await client.tracking.getTracking(trackingNumber);
    return mapInPostTrackingToStatus(response);
  }

  async downloadLabel(
    credentials: Record<string, unknown>,
    shipmentId: string,
    format: LabelFormat = LabelFormat.PDF,
  ): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }> {
    const validated = inPostCredentialsValidator.parse(
      credentials,
      "InPost credentials",
    );
    const client = this.getClient(validated);
    let apiFormat: "pdf" | "zpl" | "epl";
    switch (format) {
      case LabelFormat.ZPL:
        apiFormat = "zpl";
        break;
      case LabelFormat.EPL:
        apiFormat = "epl";
        break;
      default:
        apiFormat = "pdf";
        break;
    }
    const buffer = await client.shipments.getLabelBuffer(shipmentId, apiFormat);
    return {
      buffer,
      format,
    };
  }

  destroy(): void {
    this.pool.destroy();
  }
}
