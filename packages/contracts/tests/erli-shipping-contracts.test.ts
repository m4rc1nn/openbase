import { describe, expect, it } from "vitest";
import {
  CORE_PROVIDER_TYPES,
  CoreIntegrationProvider,
  IntegrationType,
  PROVIDER_BASE_URLS,
  getExpectedIntegrationTypeForProvider,
  isBoundCourierShipmentSource,
  isExistingMarketplaceShipmentSource,
  isMarketplaceManagedShipmentSource,
  resolveIntegrationBaseUrl,
  validateErliShippingConfig,
  validateErliShippingCredentials,
} from "../src/index";

describe("ERLI_SHIPPING contracts", () => {
  it("registers ERLI_SHIPPING as a COURIER provider with Erli base URLs", () => {
    expect(CORE_PROVIDER_TYPES[CoreIntegrationProvider.ERLI_SHIPPING]).toBe(
      IntegrationType.COURIER,
    );
    expect(getExpectedIntegrationTypeForProvider("erli_shipping")).toBe(
      IntegrationType.COURIER,
    );
    expect(PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI_SHIPPING]).toEqual(
      PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI],
    );
    expect(
      resolveIntegrationBaseUrl("ERLI_SHIPPING", {}, { sandbox: true }),
    ).toBe("https://sandbox.erli.dev/svc/shop-api");
  });

  it("validates ERLI_SHIPPING credentials and config", () => {
    expect(
      validateErliShippingCredentials({ mode: "LINKED_MARKETPLACE" }).valid,
    ).toBe(true);
    expect(validateErliShippingCredentials({ mode: "INVALID" }).valid).toBe(
      false,
    );

    expect(
      validateErliShippingConfig({
        defaultPostingPointId: "123",
        additionalInformationTemplate: "Zam {{orderNumber}}",
        sandbox: false,
      }).valid,
    ).toBe(true);
    expect(
      validateErliShippingConfig({ defaultPostingPointId: "0" }).valid,
    ).toBe(false);
    expect(
      validateErliShippingConfig({ defaultPostingPointId: 42 }).valid,
    ).toBe(true);
    expect(
      validateErliShippingConfig({ additionalInformationTemplate: "ab" }).valid,
    ).toBe(false);
  });

  it("classifies shipment sources cleanly", () => {
    expect(isBoundCourierShipmentSource("ALLEGRO_WZA")).toBe(true);
    expect(isBoundCourierShipmentSource("ERLI_SHIPPING")).toBe(true);
    expect(isBoundCourierShipmentSource("DIRECT_COURIER")).toBe(false);

    expect(isExistingMarketplaceShipmentSource("ALLEGRO_EXISTING")).toBe(true);
    expect(isExistingMarketplaceShipmentSource("ERLI_EXISTING")).toBe(true);
    expect(isExistingMarketplaceShipmentSource("ERLI_SHIPPING")).toBe(false);

    expect(isMarketplaceManagedShipmentSource("ALLEGRO_WZA")).toBe(true);
    expect(isMarketplaceManagedShipmentSource("ALLEGRO_EXISTING")).toBe(true);
    expect(isMarketplaceManagedShipmentSource("ERLI_SHIPPING")).toBe(true);
    expect(isMarketplaceManagedShipmentSource("ERLI_EXISTING")).toBe(true);
    expect(isMarketplaceManagedShipmentSource("DIRECT_COURIER")).toBe(false);
  });
});
