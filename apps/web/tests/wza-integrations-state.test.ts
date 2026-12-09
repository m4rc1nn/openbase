import { describe, expect, it } from "vitest";
import {
  IntegrationStatus,
  IntegrationType,
  type Integration,
} from "@openbase/contracts";
import {
  buildCredentialsPayload,
  buildIntegrationConfig,
  createInitialIntegrationFormValues,
  defaultTypeForProviderMode,
  resolveProviderMode,
  validateAndBuildCreateIntegrationPayload,
  validateAndBuildUpdateIntegrationPayload,
} from "../src/features/integrations/integrations-state";

const MARKETPLACE_ID = "018d4d7a-1234-7000-8000-000000000010";

describe("ALLEGRO_WZA integrations-state", () => {
  it("resolves ALLEGRO_WZA provider mode and COURIER integration type", () => {
    expect(resolveProviderMode("ALLEGRO_WZA")).toBe("ALLEGRO_WZA");
    expect(defaultTypeForProviderMode("ALLEGRO_WZA")).toBe(
      IntegrationType.COURIER,
    );
  });

  it("builds linked-marketplace credentials and separate sender/pickup addresses + services/properties", () => {
    const base = createInitialIntegrationFormValues(null);
    const values = {
      ...base,
      name: "WzA Główne",
      providerMode: "ALLEGRO_WZA" as const,
      type: IntegrationType.COURIER,
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      senderName: "Magazyn Nadawczy",
      senderStreet: "Magazynowa",
      senderBuildingNumber: "1",
      senderPostalCode: "00-001",
      senderCity: "Warszawa",
      senderCountryCode: "PL",
      useSamePickupAddress: false,
      pickupName: "Rampa Odbioru",
      pickupStreet: "Logistyczna",
      pickupBuildingNumber: "5",
      pickupPostalCode: "05-800",
      pickupCity: "Pruszków",
      pickupCountryCode: "PL",
      codIban: "PL61 1090 1014 0000 0712 1981 2874",
      codOwnerName: "Sklep Sp. z o.o.",
      wzaCredentialsId: "own-dpd-1",
      textOnLabelTemplate: "Zam {{orderNumber}}",
      defaultAdditionalServicesText: "sendingAtPoint, sendingAtPoint",
      defaultAdditionalPropertiesJson:
        '{"inpost#sendingMethod": "parcel_locker"}',
    };

    const creds = buildCredentialsPayload(values);
    expect(creds).toEqual({
      valid: true,
      credentials: {
        mode: "LINKED_MARKETPLACE",
        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      },
    });

    const config = buildIntegrationConfig(values);
    expect(config.valid).toBe(true);
    if (config.valid) {
      expect(config.config["linkedMarketplaceIntegrationId"]).toBe(
        MARKETPLACE_ID,
      );
      expect(config.config["senderAddress"]).toMatchObject({
        name: "Magazyn Nadawczy",
        city: "Warszawa",
      });
      expect(config.config["defaultPickupAddress"]).toMatchObject({
        name: "Rampa Odbioru",
        city: "Pruszków",
      });
      expect(config.config["codIban"]).toBe("PL61109010140000071219812874");
      expect(config.config["wzaCredentialsId"]).toBe("own-dpd-1");
      expect(config.config["defaultAdditionalServices"]).toEqual([
        "sendingAtPoint",
      ]);
      expect(config.config["defaultAdditionalProperties"]).toEqual({
        "inpost#sendingMethod": "parcel_locker",
      });
    }
  });

  it("rejects invalid IBAN and non-string JSON property values", () => {
    const base = createInitialIntegrationFormValues(null);
    const invalid = buildIntegrationConfig({
      ...base,
      providerMode: "ALLEGRO_WZA",
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      codIban: "PL00000000000000000000000000",
      defaultAdditionalPropertiesJson: '{"flag": 123}',
    });

    expect(invalid.valid).toBe(false);
    if (!invalid.valid) {
      expect(invalid.errors.codIban).toBe("invalidIban");
      expect(invalid.errors.defaultAdditionalPropertiesJson).toBe(
        "jsonValuesMustBeStrings",
      );
    }
  });

  it("hydrates existing ALLEGRO_WZA integration into form values", () => {
    const existing: Integration = {
      id: "018d4d7a-1234-7000-8000-000000000099",
      accountId: "018d4d7a-1234-7000-8000-000000000001",
      name: "WzA",
      type: IntegrationType.COURIER,
      provider: "ALLEGRO_WZA",
      status: IntegrationStatus.ACTIVE,
      config: {
        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
        defaultAdditionalServices: ["sendingAtPoint"],
        defaultPickupAddress: {
          name: "Rampa",
          street: "Logistyczna",
          buildingNumber: "2",
          postalCode: "00-002",
          city: "Warszawa",
          countryCode: "PL",
        },
      },
      lastSyncAt: null,
      createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
    };

    const hydrated = createInitialIntegrationFormValues(existing);
    expect(hydrated.providerMode).toBe("ALLEGRO_WZA");
    expect(hydrated.linkedMarketplaceIntegrationId).toBe(MARKETPLACE_ID);
    expect(hydrated.useSamePickupAddress).toBe(false);
    expect(hydrated.pickupCity).toBe("Warszawa");
    expect(hydrated.defaultAdditionalServicesText).toBe("sendingAtPoint");

    const createResult = validateAndBuildCreateIntegrationPayload({
      ...createInitialIntegrationFormValues(null),
      name: "WzA Konto A",
      providerMode: "ALLEGRO_WZA",
      type: IntegrationType.COURIER,
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
    });
    expect(createResult.valid).toBe(true);
    if (createResult.valid) {
      expect(createResult.payload.parentIntegrationId).toBe(MARKETPLACE_ID);
    }

    const updateResult = validateAndBuildUpdateIntegrationPayload(
      hydrated,
      existing,
    );
    expect(updateResult.valid).toBe(true);
    if (updateResult.valid) {
      expect(updateResult.payload.parentIntegrationId).toBe(MARKETPLACE_ID);
    }
  });
});
