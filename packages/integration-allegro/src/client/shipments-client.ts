import type { AllegroBaseClient } from "./base-client";
import { AllegroApiError, throwIfAllegroErrorResponse } from "./errors";
import {
  allegroCheckoutFormShipmentsValidator,
  allegroCreateShipmentCommandValidator,
  allegroDeliveryServicesValidator,
  allegroShipmentDetailsValidator,
  type AllegroCheckoutFormShipment,
  type AllegroCreateShipmentCommandResponse,
  type AllegroDeliveryService,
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
}

export interface AllegroCreateWzaShipmentInput {
  readonly commandId: string;
  readonly deliveryMethodId: string;
  readonly credentialsId?: string | null;
  readonly sender: AllegroWzaAddressParty;
  readonly receiver: AllegroWzaAddressParty;
  readonly referenceNumber: string;
  readonly packages: readonly AllegroWzaPackageSpec[];
  readonly cashOnDelivery?: {
    readonly amount: string;
    readonly currency: string;
    readonly iban?: string;
  };
  readonly insurance?: {
    readonly amount: string;
    readonly currency: string;
  };
  readonly labelFormat?: "PDF" | "ZPL" | "EPL";
}

export class AllegroShipmentsClient {
  constructor(private readonly baseClient: AllegroBaseClient) {}

  async getOrderShipments(
    checkoutFormId: string,
  ): Promise<readonly AllegroCheckoutFormShipment[]> {
    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${encodeURIComponent(checkoutFormId)}/shipments`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    await throwIfAllegroErrorResponse(response, "getOrderShipments");

    const data: unknown = await response.json();
    const parsed = allegroCheckoutFormShipmentsValidator.parse(
      data,
      "Allegro checkout-form shipments response",
    );
    return parsed.shipments;
  }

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
          deliveryMethodId: payload.deliveryMethodId,
          ...(payload.credentialsId
            ? { credentialsId: payload.credentialsId }
            : {}),
          sender: payload.sender,
          receiver: payload.receiver,
          referenceNumber: payload.referenceNumber,
          packages: payload.packages,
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
}
