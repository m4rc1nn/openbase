import type { AllegroBaseClient } from "./base-client";
import { AllegroApiError, throwIfAllegroErrorResponse } from "./errors";
import {
  allegroCancelShipmentCommandValidator,
  allegroCarrierTrackingValidator,
  allegroCheckoutFormShipmentsValidator,
  allegroCreatePickupCommandValidator,
  allegroCreateShipmentCommandValidator,
  allegroDeliveryProposalsValidator,
  allegroDeliveryServicesValidator,
  allegroPickupProposalsValidator,
  allegroShipmentDetailsValidator,
  type AllegroCancelShipmentCommandResponse,
  type AllegroCarrierTrackingResponse,
  type AllegroCheckoutFormShipment,
  type AllegroCreatePickupCommandResponse,
  type AllegroCreateShipmentCommandResponse,
  type AllegroDeliveryProposalsResponse,
  type AllegroDeliveryService,
  type AllegroPickupProposalsResponse,
  type AllegroShipmentDetails,
} from "../schemas/index";

export interface AllegroWzaAddressParty {
  readonly name: string;
  readonly company?: string;
  readonly street: string;
  readonly postalCode: string;
  readonly city: string;
  readonly countryCode: string;
  readonly email: string;
  readonly phone: string;
  readonly point?: string;
}

export interface AllegroWzaPackageSpec {
  readonly type: "PACKAGE" | "DOX" | "PALLET" | "OTHER";
  readonly weight: {
    readonly value: string;
    readonly unit: "KILOGRAMS";
  };
  readonly length?: {
    readonly value: string;
    readonly unit: "CENTIMETER";
  };
  readonly width?: {
    readonly value: string;
    readonly unit: "CENTIMETER";
  };
  readonly height?: {
    readonly value: string;
    readonly unit: "CENTIMETER";
  };
  readonly textOnLabel?: string;
}

export interface AllegroCreateWzaShipmentInput {
  readonly commandId: string;
  readonly deliveryMethodId?: string;
  readonly credentialsId?: string | null;
  readonly sender: AllegroWzaAddressParty;
  readonly receiver: AllegroWzaAddressParty;
  readonly referenceNumber: string;
  readonly packages: readonly AllegroWzaPackageSpec[];
  readonly additionalServices?: readonly string[];
  readonly additionalProperties?: Readonly<Record<string, string>>;
  readonly cashOnDelivery?: {
    readonly amount: string;
    readonly currency: string;
    readonly iban?: string;
    readonly ownerName?: string;
  };
  readonly insurance?: {
    readonly amount: string;
    readonly currency: string;
  };
  readonly labelFormat?: "PDF" | "ZPL" | "EPL";
}

export interface ExtractedAllegroPackageWaybill {
  readonly packageIndex: number;
  readonly carrierId: string | null;
  readonly carrierWaybill: string | null;
}

/**
 * Extracts carrierId and carrierWaybill from `packages[].transportingInfo`
 * (introduced in Allegro API in place of legacy `additionalProperties`),
 * falling back to `packages[].waybill` when `transportingInfo` is absent.
 * Empty strings are normalized to `null` so callers can handle pending waybills.
 */
export function extractAllegroPackageWaybills(
  details: AllegroShipmentDetails,
): readonly ExtractedAllegroPackageWaybill[] {
  const packages = details.packages ?? [];
  const defaultCarrier = details.carrier?.trim() || null;

  return packages.map((pkg, packageIndex) => {
    const infoList = pkg.transportingInfo ?? [];
    const primaryInfo =
      infoList.find(
        (entry) => (entry.carrierWaybill?.trim() ?? "").length > 0,
      ) ?? infoList[0];

    if (primaryInfo) {
      const waybill = primaryInfo.carrierWaybill?.trim() ?? "";
      return {
        packageIndex,
        carrierId: primaryInfo.carrierId?.trim() || defaultCarrier,
        carrierWaybill: waybill.length > 0 ? waybill : null,
      };
    }

    const legacyWaybill = pkg.waybill?.trim() ?? "";
    return {
      packageIndex,
      carrierId: defaultCarrier,
      carrierWaybill: legacyWaybill.length > 0 ? legacyWaybill : null,
    };
  });
}

export async function fetchAllegroOrderShipments(
  baseClient: AllegroBaseClient,
  checkoutFormId: string,
): Promise<readonly AllegroCheckoutFormShipment[]> {
  const url = `${baseClient.baseUrl}/order/checkout-forms/${encodeURIComponent(checkoutFormId)}/shipments`;
  const response = await baseClient.fetch(url, { method: "GET" });

  await throwIfAllegroErrorResponse(response, "getOrderShipments");

  const data: unknown = await response.json();
  const parsed = allegroCheckoutFormShipmentsValidator.parse(
    data,
    "Allegro checkout-form shipments response",
  );
  return parsed.shipments;
}

export class AllegroShipmentsClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async getOrderShipments(
    checkoutFormId: string,
  ): Promise<readonly AllegroCheckoutFormShipment[]> {
    return fetchAllegroOrderShipments(this.baseClient, checkoutFormId);
  }

  /**
   * @deprecated Use `getDeliveryProposals(orderId)` (`GET /shipment-management/delivery-proposals/{orderId}`) instead.
   */
  async getDeliveryServices(): Promise<readonly AllegroDeliveryService[]> {
    const url = `${this.baseClient.baseUrl}/shipment-management/delivery-services`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getDeliveryServices");

    const data: unknown = await response.json();
    const parsed = allegroDeliveryServicesValidator.parse(
      data,
      "Allegro delivery services response",
    );
    return parsed.services;
  }

  async getDeliveryProposals(
    orderId: string,
  ): Promise<AllegroDeliveryProposalsResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/delivery-proposals/${encodeURIComponent(orderId)}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getDeliveryProposals");

    const data: unknown = await response.json();
    return allegroDeliveryProposalsValidator.parse(
      data,
      "Allegro delivery proposals response",
    );
  }

  async createShipmentCommand(
    payload: AllegroCreateWzaShipmentInput,
  ): Promise<AllegroCreateShipmentCommandResponse> {
    if (payload.cashOnDelivery) {
      const codVal = Number.parseFloat(payload.cashOnDelivery.amount);
      const insVal = payload.insurance
        ? Number.parseFloat(payload.insurance.amount)
        : 0;
      if (!Number.isFinite(codVal) || codVal <= 0) {
        throw new AllegroApiError(
          "createShipmentCommand",
          422,
          "Unprocessable Entity",
          "COD amount must be a positive number.",
        );
      }
      if (!Number.isFinite(insVal) || insVal < codVal) {
        throw new AllegroApiError(
          "createShipmentCommand",
          422,
          "Unprocessable Entity",
          "Allegro WzA requires insurance.amount >= cashOnDelivery.amount.",
        );
      }
    }

    const url = `${this.baseClient.baseUrl}/shipment-management/shipments/create-commands`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({
        commandId: payload.commandId,
        input: {
          ...(payload.deliveryMethodId
            ? { deliveryMethodId: payload.deliveryMethodId }
            : {}),
          ...(payload.credentialsId
            ? { credentialsId: payload.credentialsId }
            : {}),
          sender: payload.sender,
          receiver: payload.receiver,
          referenceNumber: payload.referenceNumber,
          packages: payload.packages,
          ...(payload.additionalServices &&
          payload.additionalServices.length > 0
            ? { additionalServices: payload.additionalServices }
            : {}),
          ...(payload.additionalProperties &&
          Object.keys(payload.additionalProperties).length > 0
            ? { additionalProperties: payload.additionalProperties }
            : {}),
          ...(payload.insurance ? { insurance: payload.insurance } : {}),
          ...(payload.cashOnDelivery
            ? { cashOnDelivery: payload.cashOnDelivery }
            : {}),
          labelFormat: payload.labelFormat ?? "PDF",
        },
      }),
    });

    await throwIfAllegroErrorResponse(response, "createShipmentCommand");

    const data: unknown = await response.json();
    return allegroCreateShipmentCommandValidator.parse(
      data,
      "Allegro create shipment command response",
    );
  }

  async getCreateShipmentCommandStatus(
    commandId: string,
  ): Promise<AllegroCreateShipmentCommandResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/shipments/create-commands/${encodeURIComponent(commandId)}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(
      response,
      "getCreateShipmentCommandStatus",
    );

    const data: unknown = await response.json();
    return allegroCreateShipmentCommandValidator.parse(
      data,
      "Allegro create shipment command status response",
    );
  }

  async getShipmentDetails(
    shipmentId: string,
  ): Promise<AllegroShipmentDetails> {
    const url = `${this.baseClient.baseUrl}/shipment-management/shipments/${encodeURIComponent(shipmentId)}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getShipmentDetails");

    const data: unknown = await response.json();
    return allegroShipmentDetailsValidator.parse(
      data,
      "Allegro shipment details response",
    );
  }

  async downloadLabelA6Pdf(shipmentIds: readonly string[]): Promise<Buffer> {
    if (shipmentIds.length === 0) {
      throw new AllegroApiError(
        "downloadLabelA6Pdf",
        400,
        "Bad Request",
        "At least one shipmentId is required.",
      );
    }
    const url = `${this.baseClient.baseUrl}/shipment-management/label`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/octet-stream",
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({
        shipmentIds,
        pageSize: "A6",
      }),
    });

    await throwIfAllegroErrorResponse(response, "downloadLabelA6Pdf");

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  async cancelShipmentCommand(
    commandId: string,
    shipmentId: string,
  ): Promise<AllegroCancelShipmentCommandResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/shipments/cancel-commands`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({
        commandId,
        input: { shipmentId },
      }),
    });

    await throwIfAllegroErrorResponse(response, "cancelShipmentCommand");

    const data: unknown = await response.json();
    return allegroCancelShipmentCommandValidator.parse(
      data,
      "Allegro cancel shipment command response",
    );
  }

  async getCancelShipmentCommandStatus(
    commandId: string,
  ): Promise<AllegroCancelShipmentCommandResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/shipments/cancel-commands/${encodeURIComponent(commandId)}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(
      response,
      "getCancelShipmentCommandStatus",
    );

    const data: unknown = await response.json();
    return allegroCancelShipmentCommandValidator.parse(
      data,
      "Allegro cancel shipment command status response",
    );
  }

  async downloadProtocolPdf(shipmentIds: readonly string[]): Promise<Buffer> {
    if (shipmentIds.length === 0) {
      throw new AllegroApiError(
        "downloadProtocolPdf",
        400,
        "Bad Request",
        "At least one shipmentId is required.",
      );
    }
    const url = `${this.baseClient.baseUrl}/shipment-management/protocol`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/octet-stream",
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({ shipmentIds }),
    });

    await throwIfAllegroErrorResponse(response, "downloadProtocolPdf");

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  async getPickupProposals(input: {
    readonly shipmentIds: readonly string[];
    readonly address: AllegroWzaAddressParty;
    readonly readyDate?: string;
  }): Promise<AllegroPickupProposalsResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/pickup-proposals`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({
        shipmentIds: input.shipmentIds,
        address: input.address,
        ...(input.readyDate ? { readyDate: input.readyDate } : {}),
      }),
    });

    await throwIfAllegroErrorResponse(response, "getPickupProposals");

    const data: unknown = await response.json();
    return allegroPickupProposalsValidator.parse(
      data,
      "Allegro pickup proposals response",
    );
  }

  async createPickupCommand(input: {
    readonly commandId: string;
    readonly shipmentIds: readonly string[];
    readonly address: AllegroWzaAddressParty;
    readonly pickupTime: {
      readonly date: string;
      readonly minTime?: string;
      readonly maxTime?: string;
    };
  }): Promise<AllegroCreatePickupCommandResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/pickups/create-commands`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({
        commandId: input.commandId,
        input: {
          shipmentIds: input.shipmentIds,
          address: input.address,
          pickupTime: input.pickupTime,
        },
      }),
    });

    await throwIfAllegroErrorResponse(response, "createPickupCommand");

    const data: unknown = await response.json();
    return allegroCreatePickupCommandValidator.parse(
      data,
      "Allegro create pickup command response",
    );
  }

  async getPickupCommandStatus(
    commandId: string,
  ): Promise<AllegroCreatePickupCommandResponse> {
    const url = `${this.baseClient.baseUrl}/shipment-management/pickups/create-commands/${encodeURIComponent(commandId)}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getPickupCommandStatus");

    const data: unknown = await response.json();
    return allegroCreatePickupCommandValidator.parse(
      data,
      "Allegro create pickup command status response",
    );
  }

  async getCarrierTracking(
    carrierId: string,
    waybills: readonly string[],
  ): Promise<AllegroCarrierTrackingResponse> {
    if (waybills.length === 0) {
      throw new AllegroApiError(
        "getCarrierTracking",
        400,
        "Bad Request",
        "At least one waybill is required.",
      );
    }
    const params = new URLSearchParams();
    for (const waybill of waybills) {
      params.append("waybill", waybill);
    }
    const url = `${this.baseClient.baseUrl}/order/carriers/${encodeURIComponent(carrierId)}/tracking?${params.toString()}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getCarrierTracking");

    const data: unknown = await response.json();
    return allegroCarrierTrackingValidator.parse(
      data,
      "Allegro carrier tracking response",
    );
  }
}
