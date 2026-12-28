import { describe, it, expect } from "vitest";
import { LabelFormat } from "@openbase/contracts";
import { isRecord } from "@openbase/integrations-core";
import { InPostCourierAdapter } from "../src/adapter";
import pointsFixture from "./fixtures/points.json" with { type: "json" };
import shipmentFixture from "./fixtures/shipment.json" with { type: "json" };
import trackingFixture from "./fixtures/tracking.json" with { type: "json" };

describe("InPostCourierAdapter (Fixture Replay)", () => {
  const credentials = {
    token: "mock-inpost-bearer-token",
    organizationId: "12345",
    baseUrl: "https://api-shipx.mock",
  };

  it("validates credentials properly", async () => {
    const adapter = new InPostCourierAdapter();
    expect(await adapter.validateCredentials(credentials)).toBe(true);
    expect(await adapter.validateCredentials({ token: "only-token" })).toBe(
      false,
    );
  });

  it("fails gracefully with TypeBox validation error when points response is malformed", async () => {
    const mockFetcher: typeof fetch = async () => {
      return new Response(
        JSON.stringify({ items: [{ invalid: "point" }], count: 1 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    await expect(
      adapter.searchPickupPoints(credentials, { countryCode: "PL" }),
    ).rejects.toThrow("Validation failed for InPost points response");
  });

  it("searches and maps InPost APM pickup points", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      if (url.toString().includes("/v1/points")) {
        return new Response(JSON.stringify(pointsFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const points = await adapter.searchPickupPoints(credentials, {
      countryCode: "PL",
      query: "WAW01M",
    });

    expect(points).toHaveLength(1);
    const point = points[0];
    expect(point).toBeDefined();
    if (!point) return;

    expect(point.id).toBe("WAW01M");
    expect(point.type).toBe("LOCKER");
    expect(point.address.city).toBe("Warszawa");
    expect(point.address.postalCode).toBe("00-850");
    expect(point.latitude).toBe(52.2319);
    expect(point.longitude).toBe(20.9854);
  });

  it("creates Paczkomaty shipment and fetches waybill PDF label", async () => {
    let capturedShipmentPayload: string | undefined;

    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (urlStr.includes("/shipments/100234/label")) {
        return new Response(Buffer.from("%PDF-1.4 Mock Label File"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (urlStr.includes("/v1/organizations/12345/shipments")) {
        if (typeof init?.body === "string") {
          capturedShipmentPayload = init.body;
        }
        return new Response(JSON.stringify(shipmentFixture), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const result = await adapter.createShipment(credentials, {
      orderId: "018d4d7a-1234-7000-8000-000000000001",
      sender: {
        name: "Magazyn Centralny",
        street: "Magazynowa",
        buildingNumber: "1",
        postalCode: "01-001",
        city: "Warszawa",
        countryCode: "PL",
        email: "magazyn@example.com",
        phoneNumber: "+48111222333",
      },
      receiver: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "10",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
        pickupPointId: "WAW01M",
        email: "jan@example.com",
        phoneNumber: "+48500600700",
      },
      packages: [
        {
          weightKg: 2.5,
          dimensions: { lengthCm: 30, widthCm: 20, heightCm: 15 },
        },
      ],
      insuranceAmount: 200,
      codAmount: 0,
    });

    expect(capturedShipmentPayload).toBeDefined();
    if (!capturedShipmentPayload) return;

    const parsedPayload: unknown = JSON.parse(capturedShipmentPayload);
    expect(isRecord(parsedPayload)).toBe(true);
    if (
      isRecord(parsedPayload) &&
      isRecord(parsedPayload.custom_attributes) &&
      Array.isArray(parsedPayload.parcels) &&
      parsedPayload.parcels[0] &&
      isRecord(parsedPayload.parcels[0])
    ) {
      expect(parsedPayload.service).toBe("inpost_locker_standard");
      expect(parsedPayload.custom_attributes.target_point).toBe("WAW01M");
      expect(parsedPayload.parcels[0].template).toBe("medium");
    }

    expect(result.shipmentId).toBe("100234");
    expect(result.trackingNumber).toBe("628000123456789012345678");
    expect(result.labelFormat).toBe(LabelFormat.PDF);
  });

  it("retrieves tracking status and maps delivered event correctly", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      if (url.toString().includes("/v1/tracking/628000123456789012345678")) {
        return new Response(JSON.stringify(trackingFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const tracking = await adapter.getTrackingStatus(
      credentials,
      "628000123456789012345678",
    );

    expect(tracking.trackingNumber).toBe("628000123456789012345678");
    expect(tracking.status).toBe("delivered");
    expect(tracking.isDelivered).toBe(true);
    expect(tracking.statusDescription).toBe(
      "Przesyłka odebrana przez odbiorcę w Paczkomacie",
    );
  });

  it("maps non-locker courier shipments with receiver address, apartment number, mm dimensions, and reference", async () => {
    let capturedBody: string | undefined;
    const mockFetcher: typeof fetch = async (_url, init) => {
      if (typeof init?.body === "string") {
        capturedBody = init.body;
      }
      return new Response(JSON.stringify(shipmentFixture), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    await adapter.createShipment(credentials, {
      orderId: "018d4d7a-1234-7000-8000-000000000002",
      reference: "ORD-2026-0042",
      sender: {
        name: "Magazyn Centralny",
        street: "Magazynowa",
        buildingNumber: "1",
        apartmentNumber: "A",
        postalCode: "01-001",
        city: "Warszawa",
        countryCode: "PL",
        email: "magazyn@example.com",
        phoneNumber: "+48111222333",
      },
      receiver: {
        name: "Anna Nowak",
        street: "Marszalkowska",
        buildingNumber: "12",
        apartmentNumber: "4",
        postalCode: "00-590",
        city: "Warszawa",
        countryCode: "PL",
        email: "anna@example.com",
        phoneNumber: "+48600700800",
      },
      packages: [
        {
          weightKg: 3.2,
          dimensions: { lengthCm: 50, widthCm: 40, heightCm: 25 },
        },
      ],
    });

    expect(capturedBody).toBeDefined();
    if (!capturedBody) return;
    const parsed: unknown = JSON.parse(capturedBody);
    expect(isRecord(parsed)).toBe(true);
    if (!isRecord(parsed)) return;

    expect(parsed.service).toBe("inpost_courier_standard");
    expect(parsed.reference).toBe("ORD-2026-0042");
    expect(parsed.receiver).toMatchObject({
      email: "anna@example.com",
      phone: "+48600700800",
      address: {
        street: "Marszalkowska",
        building_number: "12",
        apartment_number: "4",
        post_code: "00-590",
        city: "Warszawa",
        country_code: "PL",
      },
    });
    expect(parsed.sender).toMatchObject({
      address: { apartment_number: "A" },
    });
    expect(parsed.parcels).toEqual([
      {
        dimensions: { length: 500, width: 400, height: 250, unit: "mm" },
        weight: { amount: 3.2, unit: "kg" },
      },
    ]);
  });

  it("rejects shipments missing receiver email or phone instead of fabricating fake contact data", async () => {
    const adapter = new InPostCourierAdapter({
      fetcher: async () =>
        new Response("should not be called", { status: 500 }),
    });
    const basePayload = {
      orderId: "018d4d7a-1234-7000-8000-000000000003",
      sender: {
        name: "Magazyn",
        street: "Magazynowa",
        buildingNumber: "1",
        postalCode: "01-001",
        city: "Warszawa",
        countryCode: "PL",
      },
      packages: [{ weightKg: 1 }],
    };

    await expect(
      adapter.createShipment(credentials, {
        ...basePayload,
        receiver: {
          name: "Jan",
          street: "Prosta",
          buildingNumber: "1",
          postalCode: "00-850",
          city: "Warszawa",
          countryCode: "PL",
          phoneNumber: "+48500600700",
        },
      }),
    ).rejects.toThrow(/email/i);

    await expect(
      adapter.createShipment(credentials, {
        ...basePayload,
        receiver: {
          name: "Jan",
          street: "Prosta",
          buildingNumber: "1",
          postalCode: "00-850",
          city: "Warszawa",
          countryCode: "PL",
          email: "jan@example.com",
        },
      }),
    ).rejects.toThrow(/phone/i);
  });

  it("downloads shipping label directly as a Buffer", async () => {
    const expectedPdf = Buffer.from("%PDF-1.4 Direct Buffer Label");
    const adapter = new InPostCourierAdapter({
      fetcher: async (url) => {
        if (url.toString().includes("/shipments/100234/label?format=pdf")) {
          return new Response(expectedPdf, {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const result = await adapter.downloadLabel(
      credentials,
      "100234",
      LabelFormat.PDF,
    );
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.equals(expectedPdf)).toBe(true);
    expect(result.format).toBe(LabelFormat.PDF);
  });
});
