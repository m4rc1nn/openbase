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

    if (!response.ok) {
      throw new Error(
        `Failed to create InPost shipment: ${response.status} ${response.statusText}`,
      );
    }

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

    if (!response.ok && response.status !== 404) {
      throw new Error(
        `Failed to cancel InPost shipment: ${response.status} ${response.statusText}`,
      );
    }
  }

  async getLabelBase64(
    shipmentId: string,
    format: "pdf" | "zpl" | "epl" = "pdf",
  ): Promise<string> {
    const url = `${this.baseClient.baseUrl}/v1/shipments/${encodeURIComponent(shipmentId)}/label?format=${format}`;
    const response = await this.baseClient.fetch(url, {
      method: "GET",
      headers: {
        Accept: format === "pdf" ? "application/pdf" : "text/plain",
      },
    });

    if (!response.ok) {
      throw new Error(
        `Failed to download InPost label: ${response.status} ${response.statusText}`,
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer).toString("base64");
  }
}
