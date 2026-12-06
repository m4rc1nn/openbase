import { describe, expect, it } from "vitest";
import {
  AllegroWzaCourierAdapter,
  extractAllegroPackageWaybills,
} from "../src/index";

const CREDENTIALS = {
  accessToken: "mock-allegro-token",
  baseUrl: "https://api.allegro.mock",
};

describe("AllegroWzaCourierAdapter & Modern WzA Endpoints", () => {
  it("fetches delivery proposals without using deprecated delivery-services", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      expect(url.toString()).toBe(
        "https://api.allegro.mock/shipment-management/delivery-proposals/cf-123",
      );
      return new Response(
        JSON.stringify({
          suggestedInput: {
            deliveryMethodId: "method-dpd",
            credentialsId: null,
            cashOnDelivery: { amount: "149.90", currency: "PLN" },
            insurance: { amount: "149.90", currency: "PLN" },
            additionalServices: ["sendingAtPoint"],
            additionalProperties: { "dpd#pickup": "true" },
          },
          deliveryOptions: [
            {
              deliveryMethodId: "method-dpd",
              credentialsId: null,
              name: "Allegro Kurier DPD",
              carrierId: "DPD",
              owner: "ALLEGRO",
              packageTypes: ["PACKAGE"],
              additionalServices: [
                {
                  id: "sendingAtPoint",
                  name: "Nadanie w punkcie",
                  description: null,
                },
              ],
              additionalProperties: [],
              cashOnDelivery: {
                limit: { amount: "5000.00", currency: "PLN" },
                forceRequireIban: true,
              },
              insurance: { limit: { amount: "50000.00", currency: "PLN" } },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const adapter = new AllegroWzaCourierAdapter({ fetcher: mockFetcher });
    const proposals = await adapter.getDeliveryProposals(CREDENTIALS, "cf-123");
    expect(proposals.suggestedInput?.deliveryMethodId).toBe("method-dpd");
    expect(proposals.suggestedInput?.cashOnDelivery?.amount).toBe("149.90");
    expect(proposals.deliveryOptions?.[0]?.carrierId).toBe("DPD");
    adapter.destroy();
  });

  it("extracts carrierId and carrierWaybill from packages.transportingInfo and handles pending empty waybill", () => {
    const withWaybill = extractAllegroPackageWaybills({
      id: "ship-1",
      carrier: "DPD",
      packages: [
        {
          waybill: null,
          type: "PACKAGE",
          transportingInfo: [
            { carrierId: "DPD", carrierWaybill: "0000123456789U" },
          ],
        },
        {
          waybill: null,
          type: "PACKAGE",
          transportingInfo: [{ carrierId: "DPD", carrierWaybill: "" }],
        },
      ],
    });

    expect(withWaybill).toEqual([
      { packageIndex: 0, carrierId: "DPD", carrierWaybill: "0000123456789U" },
      { packageIndex: 1, carrierId: "DPD", carrierWaybill: null },
    ]);
  });

  it("supports cancel-commands, protocol PDF, pickup-proposals (pickupTimes), pickups/create-commands, and carrier tracking", async () => {
    const protocolSample = Buffer.from("%PDF-1.4\n%protocol\n", "utf8");
    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (
        urlStr.endsWith("/shipment-management/shipments/cancel-commands") &&
        init?.method === "POST"
      ) {
        return new Response(
          JSON.stringify({ commandId: "cancel-cmd-1", status: "SUCCESS" }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.endsWith("/shipment-management/protocol") &&
        init?.method === "POST"
      ) {
        return new Response(protocolSample, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      if (
        urlStr.endsWith("/shipment-management/pickup-proposals") &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body));
        expect(body.address.city).toBe("Warszawa");
        return new Response(
          JSON.stringify({
            pickupTimes: [
              { date: "2026-12-07", minTime: "10:00", maxTime: "14:00" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.endsWith("/shipment-management/pickups/create-commands") &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body));
        expect(body.input.pickupTime).toEqual({
          date: "2026-12-07",
          minTime: "10:00",
          maxTime: "14:00",
        });
        return new Response(
          JSON.stringify({
            commandId: "pickup-cmd-1",
            status: "SUCCESS",
            pickupId: "pickup-1",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.startsWith(
          "https://api.allegro.mock/order/carriers/DPD/tracking?",
        )
      ) {
        return new Response(
          JSON.stringify({
            carrierId: "DPD",
            waybills: [
              {
                waybill: "0000123456789U",
                trackingDetails: {
                  statuses: [
                    {
                      occurredAt: "2026-12-06T12:00:00Z",
                      code: "IN_TRANSIT",
                      description: "Przesyłka w drodze",
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroWzaCourierAdapter({ fetcher: mockFetcher });

    await adapter.cancelWzaShipment(CREDENTIALS, "ship-1", {
      commandId: "cancel-cmd-1",
      pollDelayMs: 0,
    });

    const protocol = await adapter.downloadProtocolPdf(CREDENTIALS, ["ship-1"]);
    expect(protocol.equals(protocolSample)).toBe(true);

    const address = {
      name: "Magazyn",
      street: "Prosta",
      buildingNumber: "10",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    };

    const proposals = await adapter.getPickupProposals(CREDENTIALS, {
      shipmentIds: ["ship-1"],
      address,
    });
    expect(proposals.pickupTimes?.[0]?.date).toBe("2026-12-07");

    const pickup = await adapter.createPickup(CREDENTIALS, {
      commandId: "pickup-cmd-1",
      shipmentIds: ["ship-1"],
      address,
      pickupTime: { date: "2026-12-07", minTime: "10:00", maxTime: "14:00" },
      pollDelayMs: 0,
    });
    expect(pickup.pickupId).toBe("pickup-1");

    const tracking = await adapter.getCarrierTracking(CREDENTIALS, "DPD", [
      "0000123456789U",
    ]);
    expect(tracking.waybills[0]?.trackingDetails?.statuses?.[0]?.code).toBe(
      "IN_TRANSIT",
    );

    adapter.destroy();
  });
});
