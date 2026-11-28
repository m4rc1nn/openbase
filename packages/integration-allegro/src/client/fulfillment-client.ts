import type { AllegroBaseClient } from "./base-client";
import {
  allegroAddShipmentValidator,
  allegroCarriersValidator,
  allegroCheckoutFormShipmentsValidator,
  allegroCheckoutFormValidator,
  allegroFulfillmentUpdateValidator,
  type AllegroAddShipmentRequest,
  type AllegroCarrier,
  type AllegroCheckoutFormShipment,
  type AllegroOutboundFulfillmentStatus,
} from "../schemas/index";
import { wouldRegressAllegroFulfillment } from "../mappers/status-mapper";

const CARRIER_CACHE_TTL_MS = 60 * 60 * 1000;
const DISALLOWED_CARRIER_IDS: ReadonlySet<string> = new Set(["ALLEGRO"]);

export interface ResolvedAllegroCarrier {
  readonly carrierId: string;
  readonly carrierName?: string;
}

export class AllegroFulfillmentClient {
  private cachedCarriers: {
    readonly items: readonly AllegroCarrier[];
    readonly expiresAt: number;
  } | null = null;

  constructor(private readonly baseClient: AllegroBaseClient) {}

  async getSupportedCarriers(): Promise<readonly AllegroCarrier[]> {
    const now = Date.now();
    if (this.cachedCarriers && this.cachedCarriers.expiresAt > now) {
      return this.cachedCarriers.items;
    }

    const url = `${this.baseClient.baseUrl}/order/carriers`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch Allegro carriers: ${response.status} ${response.statusText}`,
      );
    }

    const data: unknown = await response.json();
    const parsed = allegroCarriersValidator.parse(
      data,
      "Allegro carriers response",
    );
    const usable = parsed.carriers.filter(
      (carrier) => !DISALLOWED_CARRIER_IDS.has(carrier.id.toUpperCase()),
    );

    this.cachedCarriers = {
      items: usable,
      expiresAt: now + CARRIER_CACHE_TTL_MS,
    };
    return usable;
  }

  async resolveCarrier(carrier?: string): Promise<ResolvedAllegroCarrier> {
    const trimmed = carrier?.trim();
    if (!trimmed) {
      return { carrierId: "OTHER", carrierName: "Courier" };
    }

    const normalized = trimmed.toUpperCase();
    const carriers = await this.getSupportedCarriers();

    const exactId = carriers.find((c) => c.id.toUpperCase() === normalized);
    if (exactId) {
      return { carrierId: exactId.id };
    }

    const byName = carriers.find((c) =>
      c.name.toUpperCase().includes(normalized),
    );
    if (byName) {
      return { carrierId: byName.id };
    }

    if (DISALLOWED_CARRIER_IDS.has(normalized)) {
      return { carrierId: "OTHER", carrierName: "Courier" };
    }

    return { carrierId: "OTHER", carrierName: trimmed };
  }

  async getOrderShipments(
    checkoutFormId: string,
  ): Promise<readonly AllegroCheckoutFormShipment[]> {
    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${checkoutFormId}/shipments`;
    const response = await this.baseClient.fetch(url, { method: "GET" });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch Allegro shipments: ${response.status} ${response.statusText}`,
      );
    }

    const data: unknown = await response.json();
    const parsed = allegroCheckoutFormShipmentsValidator.parse(
      data,
      "Allegro checkout-form shipments response",
    );
    return parsed.shipments;
  }

  async addOrderShipment(
    checkoutFormId: string,
    payload: AllegroAddShipmentRequest,
  ): Promise<void> {
    allegroAddShipmentValidator.assert(
      payload,
      "Allegro add shipment request",
    );

    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${checkoutFormId}/shipments`;
    const response = await this.baseClient.fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(
        `Failed to add Allegro shipment tracking: ${response.status} ${response.statusText}`,
      );
    }
  }

  async attachTrackingIfMissing(
    checkoutFormId: string,
    trackingNumber: string,
    carrier?: string,
  ): Promise<boolean> {
    const existing = await this.getOrderShipments(checkoutFormId);
    const alreadyAttached = existing.some(
      (shipment) => shipment.waybill === trackingNumber,
    );
    if (alreadyAttached) {
      return false;
    }

    const resolvedCarrier = await this.resolveCarrier(carrier);
    await this.addOrderShipment(checkoutFormId, {
      carrierId: resolvedCarrier.carrierId,
      waybill: trackingNumber,
      ...(resolvedCarrier.carrierName
        ? { carrierName: resolvedCarrier.carrierName }
        : {}),
    });
    return true;
  }

  async getCheckoutFormFulfillmentStatus(
    checkoutFormId: string,
  ): Promise<string | null> {
    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${checkoutFormId}`;
    const response = await this.baseClient.fetch(url, { method: "GET" });
    if (!response.ok) {
      return null;
    }
    const data: unknown = await response.json().catch(() => null);
    if (!allegroCheckoutFormValidator.check(data)) {
      return null;
    }
    return data.fulfillment?.status ?? null;
  }

  async updateFulfillmentStatus(
    checkoutFormId: string,
    status: AllegroOutboundFulfillmentStatus,
  ): Promise<boolean> {
    allegroFulfillmentUpdateValidator.assert(
      { status },
      "Allegro fulfillment update payload",
    );

    const currentStatus =
      await this.getCheckoutFormFulfillmentStatus(checkoutFormId);
    if (wouldRegressAllegroFulfillment(currentStatus, status)) {
      return false;
    }

    const url = `${this.baseClient.baseUrl}/order/checkout-forms/${checkoutFormId}/fulfillment`;
    const response = await this.baseClient.fetch(url, {
      method: "PUT",
      headers: {
        "Content-Type": "application/vnd.allegro.public.v1+json",
      },
      body: JSON.stringify({ status }),
    });

    if (!response.ok) {
      throw new Error(
        `Failed to update Allegro fulfillment: ${response.status} ${response.statusText}`,
      );
    }
    return true;
  }
}
