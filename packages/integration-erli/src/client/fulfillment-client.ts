import { wouldRegressErliSellerStatus } from "../mappers/status-mapper";
import {
  erliCreateExternalParcelResponseValidator,
  erliOrderValidator,
  type ErliExternalParcelStatus,
  type ErliExternalShipmentVendor,
  type ErliOrder,
  type ErliSellerStatus,
} from "../schemas/index";
import type { ErliBaseClient } from "./base-client";
import { ErliApiError, throwIfErliErrorResponse } from "./errors";

export interface CreateExternalShipmentParams {
  readonly orderId: string;
  readonly vendor: ErliExternalShipmentVendor;
  readonly trackingNumber?: string;
  readonly status?: ErliExternalParcelStatus;
}

export class ErliFulfillmentClient {
  constructor(private readonly base: ErliBaseClient) {}

  private async fetchOrderOptional(orderId: string): Promise<ErliOrder | null> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/${encodeURIComponent(orderId)}`,
      { method: "GET" },
    );
    if (response.status === 404) {
      return null;
    }
    await throwIfErliErrorResponse(response, "getOrderForFulfillment");
    const raw: unknown = await response.json();
    return erliOrderValidator.parse(raw, `GET /orders/${orderId}`);
  }

  async updateOrderStatus(
    orderId: string,
    status: ErliSellerStatus,
  ): Promise<boolean> {
    const existing = await this.fetchOrderOptional(orderId);
    if (
      existing &&
      wouldRegressErliSellerStatus(existing.sellerStatus, status)
    ) {
      return false;
    }

    const response = await this.base.fetch(
      `${this.base.baseUrl}/orders/${encodeURIComponent(orderId)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );
    await throwIfErliErrorResponse(response, "updateOrderStatus");
    return true;
  }

  async attachTrackingIfMissing(
    params: CreateExternalShipmentParams,
  ): Promise<boolean> {
    if (params.trackingNumber) {
      const existing = await this.fetchOrderOptional(params.orderId);
      const currentTracking =
        existing?.deliveryTracking?.trackingNumber?.trim();
      if (currentTracking && currentTracking === params.trackingNumber) {
        return false;
      }
    }

    await this.createExternalShipment(params);
    return true;
  }

  async createExternalShipment(
    params: CreateExternalShipmentParams,
  ): Promise<void> {
    const item: Record<string, unknown> = {
      orderId: params.orderId,
      vendor: params.vendor,
    };
    if (params.trackingNumber) {
      item["trackingNumber"] = params.trackingNumber;
    }
    if (params.status) {
      item["status"] = params.status;
    }

    const response = await this.base.fetch(
      `${this.base.baseUrl}/shipping/external`,
      {
        method: "POST",
        body: JSON.stringify([item]),
      },
    );
    await throwIfErliErrorResponse(response, "createExternalShipment");

    const raw: unknown = await response.json();
    const results = erliCreateExternalParcelResponseValidator.parse(
      raw,
      "POST /shipping/external",
    );

    const first = results[0];
    if (first?.error && first.error.length > 0) {
      const errEntry = first.error[0];
      throw new ErliApiError(
        "createExternalShipment",
        400,
        "External Shipment Error",
        errEntry
          ? `${errEntry.errorCode}: ${errEntry.errorMessage}`
          : "Failed to register external shipment on Erli.",
      );
    }
  }
}
