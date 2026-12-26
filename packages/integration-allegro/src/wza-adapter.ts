import { randomUUID } from "node:crypto";
import {
  LabelFormat,
  type Address,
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
import {
  AllegroApiError,
  AllegroClient,
  extractAllegroPackageWaybills,
  type AllegroCreateWzaShipmentInput,
  type AllegroWzaAddressParty,
} from "./client/index";
import {
  allegroCredentialsValidator,
  type AllegroCarrierTrackingResponse,
  type AllegroCreatePickupCommandResponse,
  type AllegroCreateShipmentCommandResponse,
  type AllegroCredentials,
  type AllegroDeliveryProposalsResponse,
  type AllegroPickupProposalsResponse,
  type AllegroShipmentDetails,
} from "./schemas/index";

function formatStreetWithNumber(address: Address): string {
  return address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
}

export function toAllegroWzaAddressParty(
  address: Address,
  options?: { readonly point?: string },
): AllegroWzaAddressParty {
  return {
    name: address.name,
    ...(address.company ? { company: address.company } : {}),
    street: formatStreetWithNumber(address),
    postalCode: address.postalCode,
    city: address.city,
    countryCode: address.countryCode,
    email: address.email ?? "warehouse@openbase.local",
    phone: address.phoneNumber ?? "+48123456789",
    ...(options?.point ? { point: options.point } : {}),
  };
}

export class AllegroWzaCourierAdapter implements CourierAdapter {
  readonly id = "ALLEGRO_WZA";
  readonly name = "Wysyłam z Allegro";
  readonly supportedFormats = [LabelFormat.PDF];
  readonly trackingBatchSize = 20;

  private readonly pool: ClientPool<AllegroClient, AllegroCredentials>;

  constructor(options?: { fetcher?: typeof fetch }) {
    this.pool = new ClientPool<AllegroClient, AllegroCredentials>({
      create: (credentials) =>
        new AllegroClient({
          accessToken: credentials.accessToken,
          baseUrl: credentials.baseUrl,
          fetcher: options?.fetcher,
        }),
      getKey: (credentials) =>
        `${credentials.baseUrl || "default"}:${credentials.integrationId ?? credentials.accountId ?? "default"}`,
    });
  }

  private getClient(credentials: Record<string, unknown>): AllegroClient {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Linked Allegro Marketplace credentials",
    );
    const client = this.pool.get(validated);
    client.base.setAccessToken(validated.accessToken);
    return client;
  }

  async validateCredentials(
    credentials: Record<string, unknown>,
  ): Promise<boolean> {
    return allegroCredentialsValidator.check(credentials);
  }

  async searchPickupPoints(
    _credentials: Record<string, unknown>,
    _params: SearchPickupPointsParams,
  ): Promise<PickupPoint[]> {
    return [];
  }

  async getDeliveryProposals(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<AllegroDeliveryProposalsResponse> {
    const client = this.getClient(credentials);
    return client.shipments.getDeliveryProposals(externalOrderId);
  }

  async createWzaShipmentCommand(
    credentials: Record<string, unknown>,
    input: AllegroCreateWzaShipmentInput,
  ): Promise<AllegroCreateShipmentCommandResponse> {
    const client = this.getClient(credentials);
    return client.shipments.createShipmentCommand(input);
  }

  async getCreateShipmentCommandStatus(
    credentials: Record<string, unknown>,
    commandId: string,
  ): Promise<AllegroCreateShipmentCommandResponse> {
    const client = this.getClient(credentials);
    return client.shipments.getCreateShipmentCommandStatus(commandId);
  }

  async getShipmentDetails(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<AllegroShipmentDetails> {
    const client = this.getClient(credentials);
    return client.shipments.getShipmentDetails(shipmentId);
  }

  async downloadWzaLabelA6Pdf(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
  ): Promise<Buffer> {
    const client = this.getClient(credentials);
    return client.shipments.downloadLabelA6Pdf(shipmentIds);
  }

  async downloadLabel(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<{ readonly buffer: Buffer; readonly format: LabelFormat }> {
    const buffer = await this.downloadWzaLabelA6Pdf(credentials, [shipmentId]);
    return {
      buffer,
      format: LabelFormat.PDF,
    };
  }

  async cancelWzaShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
    options?: {
      readonly commandId?: string;
      readonly maxPollAttempts?: number;
      readonly pollDelayMs?: number;
    },
  ): Promise<void> {
    const client = this.getClient(credentials);
    const commandId = options?.commandId ?? randomUUID();
    let status = await client.shipments.cancelShipmentCommand(
      commandId,
      shipmentId,
    );

    const maxAttempts = options?.maxPollAttempts ?? 8;
    const pollDelayMs = options?.pollDelayMs ?? 1000;

    for (
      let attempt = 0;
      attempt < maxAttempts &&
      (!status.status || status.status === "IN_PROGRESS");
      attempt += 1
    ) {
      if (pollDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
      }
      status = await client.shipments.getCancelShipmentCommandStatus(
        status.commandId,
      );
    }

    if (status.status === "ERROR") {
      const firstErr = status.errors?.[0];
      throw new AllegroApiError(
        "cancelWzaShipment",
        422,
        "Unprocessable Entity",
        firstErr?.message ??
          firstErr?.details ??
          "Allegro WzA rejected shipment cancellation.",
      );
    }

    if (!status.status || status.status === "IN_PROGRESS") {
      throw new AllegroApiError(
        "cancelWzaShipment",
        504,
        "Gateway Timeout",
        `Timed out waiting for Allegro WzA shipment cancellation command '${status.commandId}'.`,
      );
    }
  }

  async downloadProtocolPdf(
    credentials: Record<string, unknown>,
    shipmentIds: readonly string[],
  ): Promise<Buffer> {
    const client = this.getClient(credentials);
    return client.shipments.downloadProtocolPdf(shipmentIds);
  }

  async getPickupProposals(
    credentials: Record<string, unknown>,
    input: {
      readonly shipmentIds: readonly string[];
      readonly address: Address;
      readonly readyDate?: string;
    },
  ): Promise<AllegroPickupProposalsResponse> {
    const client = this.getClient(credentials);
    return client.shipments.getPickupProposals({
      shipmentIds: input.shipmentIds,
      address: toAllegroWzaAddressParty(input.address),
      readyDate: input.readyDate,
    });
  }

  async createPickup(
    credentials: Record<string, unknown>,
    input: {
      readonly commandId?: string;
      readonly shipmentIds: readonly string[];
      readonly address: Address;
      readonly pickupTime: {
        readonly date: string;
        readonly minTime?: string;
        readonly maxTime?: string;
      };
      readonly maxPollAttempts?: number;
      readonly pollDelayMs?: number;
    },
  ): Promise<AllegroCreatePickupCommandResponse> {
    const client = this.getClient(credentials);
    const commandId = input.commandId ?? randomUUID();
    let status = await client.shipments.createPickupCommand({
      commandId,
      shipmentIds: input.shipmentIds,
      address: toAllegroWzaAddressParty(input.address),
      pickupTime: input.pickupTime,
    });

    const maxAttempts = input.maxPollAttempts ?? 8;
    const pollDelayMs = input.pollDelayMs ?? 1000;

    for (
      let attempt = 0;
      attempt < maxAttempts &&
      (!status.status || status.status === "IN_PROGRESS");
      attempt += 1
    ) {
      if (pollDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
      }
      status = await client.shipments.getPickupCommandStatus(status.commandId);
    }

    if (status.status === "ERROR") {
      const firstErr = status.errors?.[0];
      throw new AllegroApiError(
        "createPickup",
        422,
        "Unprocessable Entity",
        firstErr?.message ??
          firstErr?.details ??
          "Allegro WzA rejected courier pickup request.",
      );
    }

    return status;
  }

  async getCarrierTracking(
    credentials: Record<string, unknown>,
    carrierId: string,
    waybills: readonly string[],
  ): Promise<AllegroCarrierTrackingResponse> {
    const client = this.getClient(credentials);
    return client.shipments.getCarrierTracking(carrierId, waybills);
  }

  async createShipment(
    credentials: Record<string, unknown>,
    payload: CreateShipmentPayload,
  ): Promise<ShipmentResult> {
    const client = this.getClient(credentials);
    const commandId = payload.idempotencyKey
      ? payload.idempotencyKey
      : randomUUID();
    const created = await client.shipments.createShipmentCommand({
      commandId,
      sender: toAllegroWzaAddressParty(payload.sender),
      receiver: toAllegroWzaAddressParty(payload.receiver, {
        point: payload.receiver.pickupPointId,
      }),
      referenceNumber: payload.reference ?? payload.orderId,
      packages: payload.packages.map((pkg) => ({
        type: "PACKAGE",
        weight: {
          value: pkg.weightKg.toFixed(2),
          unit: "KILOGRAMS",
        },
        ...(pkg.dimensions
          ? {
              length: {
                value: String(Math.max(1, Math.round(pkg.dimensions.lengthCm))),
                unit: "CENTIMETER" as const,
              },
              width: {
                value: String(Math.max(1, Math.round(pkg.dimensions.widthCm))),
                unit: "CENTIMETER" as const,
              },
              height: {
                value: String(Math.max(1, Math.round(pkg.dimensions.heightCm))),
                unit: "CENTIMETER" as const,
              },
            }
          : {}),
      })),
      ...(payload.codAmount && payload.codAmount > 0
        ? {
            cashOnDelivery: {
              amount: payload.codAmount.toFixed(2),
              currency: payload.codCurrency ?? "PLN",
            },
            insurance: {
              amount: (payload.insuranceAmount ?? payload.codAmount).toFixed(2),
              currency: payload.codCurrency ?? "PLN",
            },
          }
        : {}),
      labelFormat: "PDF",
    });

    let commandStatus = created;
    for (
      let attempt = 0;
      attempt < 8 &&
      (!commandStatus.status || commandStatus.status === "IN_PROGRESS");
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      commandStatus = await client.shipments.getCreateShipmentCommandStatus(
        created.commandId,
      );
    }

    if (!commandStatus.shipmentId) {
      throw new AllegroApiError(
        "createShipment",
        502,
        "Bad Gateway",
        "Allegro WzA did not return a shipmentId.",
      );
    }

    const details = await client.shipments.getShipmentDetails(
      commandStatus.shipmentId,
    );
    const extracted = extractAllegroPackageWaybills(details);
    const trackingNumber = extracted[0]?.carrierWaybill ?? "";

    return {
      shipmentId: commandStatus.shipmentId,
      trackingNumber,
      labelFormat: LabelFormat.PDF,
    };
  }

  async cancelShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<void> {
    await this.cancelWzaShipment(credentials, shipmentId);
  }

  async getBatchTrackingStatus(
    credentials: Record<string, unknown>,
    carrierId: string,
    waybills: readonly string[],
  ): Promise<ReadonlyMap<string, TrackingStatus>> {
    const response = await this.getCarrierTracking(credentials, carrierId, [
      ...waybills,
    ]);
    const results = new Map<string, TrackingStatus>();
    for (const entry of response.waybills) {
      const statuses = entry.trackingDetails?.statuses ?? [];
      const latest = statuses[statuses.length - 1];
      const code = latest?.code?.trim() || "PENDING";
      results.set(entry.waybill, {
        trackingNumber: entry.waybill,
        status: code,
        statusDescription: latest?.description ?? undefined,
        timestamp:
          latest?.occurredAt ??
          entry.trackingDetails?.updatedAt ??
          new Date().toISOString(),
        isDelivered: code.toUpperCase() === "DELIVERED",
      });
    }
    return results;
  }

  async getTrackingStatus(
    credentials: Record<string, unknown>,
    trackingNumber: string,
  ): Promise<TrackingStatus> {
    const batch = await this.getBatchTrackingStatus(credentials, "ALLEGRO", [
      trackingNumber,
    ]);
    return (
      batch.get(trackingNumber) ?? {
        trackingNumber,
        status: "PENDING",
        timestamp: new Date().toISOString(),
        isDelivered: false,
      }
    );
  }

  destroy(): void {
    this.pool.destroy();
  }
}
