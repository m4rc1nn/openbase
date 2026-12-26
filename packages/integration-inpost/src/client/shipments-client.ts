import { throwIfIntegrationErrorResponse } from "@openbase/integrations-core";
import type { InPostBaseClient } from "./base-client";
import {
  inPostShipmentRequestValidator,
  inPostShipmentResponseValidator,
  type InPostShipmentRequest,
  type InPostShipmentResponse,
} from "../schemas/index";

export class InPostShipmentsClient {
  constructor(private readonly baseClient: InPostBaseClient) {}

  async createShipment(
    payload: InPostShipmentRequest,
  ): Promise<InPostShipmentResponse> {
    inPostShipmentRequestValidator.assert(payload, "InPost shipment request");

    const url = `${this.baseClient.baseUrl}/v1/organizations/${encodeURIComponent(this.baseClient.organizationId)}/shipments`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });

    await throwIfIntegrationErrorResponse({
      provider: "INPOST",
      operation: "createShipment",
      response,
      formatMessage: (detail) =>
        `Failed to create InPost shipment: ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ""}`,
    });

    const data: unknown = await response.json();
    return inPostShipmentResponseValidator.parse(
      data,
      "InPost shipment response",
    );
  }

  async cancelShipment(shipmentId: string): Promise<void> {
    const url = `${this.baseClient.baseUrl}/v1/shipments/${encodeURIComponent(shipmentId)}`;
    const response = await this.baseClient.fetch(url, {
      method: "DELETE",
      headers: { Accept: "application/json" },
    });

    if (response.status !== 404) {
      await throwIfIntegrationErrorResponse({
        provider: "INPOST",
        operation: "cancelShipment",
        response,
        formatMessage: (detail) =>
          `Failed to cancel InPost shipment: ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ""}`,
      });
    }
  }

  async getLabelBuffer(
    shipmentId: string,
    format: "pdf" | "zpl" | "epl" = "pdf",
  ): Promise<Buffer> {
    const url = `${this.baseClient.baseUrl}/v1/shipments/${encodeURIComponent(shipmentId)}/label?format=${format}`;
    const response = await this.baseClient.fetch(url, {
      method: "GET",
      headers: {
        Accept: format === "pdf" ? "application/pdf" : "text/plain",
      },
    });

    await throwIfIntegrationErrorResponse({
      provider: "INPOST",
      operation: "getLabel",
      response,
      formatMessage: (detail) =>
        `Failed to download InPost label: ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ""}`,
    });

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  async getLabelBase64(
    shipmentId: string,
    format: "pdf" | "zpl" | "epl" = "pdf",
  ): Promise<string> {
    const buffer = await this.getLabelBuffer(shipmentId, format);
    return buffer.toString("base64");
  }
}
