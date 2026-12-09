import { describe, expect, it } from "vitest";
import { Value } from "@sinclair/typebox/value";
import {
  CoreIntegrationProvider,
  CourierBindingMode,
  CreateIntegrationRequestSchema,
  DispatchShipmentRequestSchema,
  IntegrationSchema,
  IntegrationStatus,
  IntegrationSummarySchema,
  IntegrationType,
  UpdateIntegrationRequestSchema,
  getExpectedIntegrationTypeForProvider,
  isValidIbanSyntax,
  normalizeDispatchPackages,
  resolveIntegrationBaseUrl,
  validateAllegroWzaConfig,
  validateAllegroWzaCredentials,
} from "../src/index";

const MARKETPLACE_ID = "018d4d7a-1234-7000-8000-000000000010";
const ORDER_ID = "018d4d7a-1234-7000-8000-000000000020";

describe("ALLEGRO_WZA Contracts", () => {
  it("registers ALLEGRO_WZA as COURIER with Allegro production/sandbox URLs", () => {
    expect(
      getExpectedIntegrationTypeForProvider(
        CoreIntegrationProvider.ALLEGRO_WZA,
      ),
    ).toBe(IntegrationType.COURIER);
    expect(
      resolveIntegrationBaseUrl(
        CoreIntegrationProvider.ALLEGRO_WZA,
        {},
        { sandbox: true },
      ),
    ).toBe("https://api.allegro.pl.allegrosandbox.pl");
    expect(
      resolveIntegrationBaseUrl(
        CoreIntegrationProvider.ALLEGRO_WZA,
        {},
        { sandbox: false },
      ),
    ).toBeUndefined();
  });

  it("validates IBAN syntax with Mod-97", () => {
    expect(isValidIbanSyntax("PL61 1090 1014 0000 0712 1981 2874")).toBe(true);
    expect(isValidIbanSyntax("PL61109010140000071219812875")).toBe(false);
    expect(isValidIbanSyntax("INVALID")).toBe(false);
  });

  it("validates ALLEGRO_WZA credentials and config", () => {
    const creds = validateAllegroWzaCredentials({
      mode: "LINKED_MARKETPLACE",
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
    });
    expect(creds.valid).toBe(true);

    const validConfig = validateAllegroWzaConfig({
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      codIban: "PL61109010140000071219812874",
      codOwnerName: "Jan Kowalski",
      wzaCredentialsId: "own-contract-1",
      defaultAdditionalServices: ["sendingAtPoint"],
      defaultAdditionalProperties: { "inpost#sendingMethod": "parcel_locker" },
      textOnLabelTemplate: "Order {{orderNumber}}",
    });
    expect(validConfig.valid).toBe(true);

    const badIbanConfig = validateAllegroWzaConfig({
      linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      codIban: "PL00000000000000000000000000",
    });
    expect(badIbanConfig.valid).toBe(false);
    if (!badIbanConfig.valid) {
      expect(badIbanConfig.errors[0]?.field).toBe("codIban");
    }
  });

  it("enforces max 10 packages in DispatchShipmentRequestSchema and normalizes single/multi packages", () => {
    const singleOk = Value.Check(DispatchShipmentRequestSchema, {
      orderId: ORDER_ID,
      package: { weight: 1.5, width: 200, height: 100, length: 300 },
    });
    expect(singleOk).toBe(true);

    const tenPackages = Array.from({ length: 10 }, (_, idx) => ({
      type: "PACKAGE" as const,
      weight: 1 + idx * 0.1,
      textOnLabel: `Paczka ${idx + 1}`,
    }));
    expect(
      Value.Check(DispatchShipmentRequestSchema, {
        orderId: ORDER_ID,
        packages: tenPackages,
      }),
    ).toBe(true);

    const elevenPackages = [
      ...tenPackages,
      { type: "PACKAGE" as const, weight: 2 },
    ];
    expect(
      Value.Check(DispatchShipmentRequestSchema, {
        orderId: ORDER_ID,
        packages: elevenPackages,
      }),
    ).toBe(false);

    expect(
      normalizeDispatchPackages({
        package: { weight: 1.2 },
      }),
    ).toHaveLength(1);
    expect(
      normalizeDispatchPackages({
        package: { weight: 1.2 },
        packages: [{ weight: 2.0 }, { weight: 3.0 }],
      }),
    ).toHaveLength(2);
  });

  it("supports parentIntegrationId and bindingMode on integration schemas and optional linkedMarketplaceIntegrationId", () => {
    const accountId = "018d4d7a-1234-7000-8000-000000000001";
    const integrationId = "018d4d7a-1234-7000-8000-000000000002";

    expect(
      Value.Check(CreateIntegrationRequestSchema, {
        name: "WzA Konto A",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        parentIntegrationId: MARKETPLACE_ID,
        credentials: { mode: "LINKED_MARKETPLACE" },
        config: {},
      }),
    ).toBe(true);

    expect(
      Value.Check(UpdateIntegrationRequestSchema, {
        parentIntegrationId: MARKETPLACE_ID,
      }),
    ).toBe(true);

    expect(
      Value.Check(IntegrationSchema, {
        id: integrationId,
        accountId,
        name: "WzA Konto A",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        status: IntegrationStatus.ACTIVE,
        parentIntegrationId: MARKETPLACE_ID,
        bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
        config: {},
        lastSyncAt: null,
        createdAt: "2026-12-09T00:00:00.000Z",
        updatedAt: "2026-12-09T00:00:00.000Z",
      }),
    ).toBe(true);

    expect(
      Value.Check(IntegrationSummarySchema, {
        id: integrationId,
        name: "WzA Konto A",
        type: IntegrationType.COURIER,
        provider: CoreIntegrationProvider.ALLEGRO_WZA,
        status: IntegrationStatus.ACTIVE,
        parentIntegrationId: MARKETPLACE_ID,
        bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
        lastSyncAt: null,
      }),
    ).toBe(true);

    expect(
      validateAllegroWzaCredentials({ mode: "LINKED_MARKETPLACE" }).valid,
    ).toBe(true);
    expect(validateAllegroWzaConfig({}).valid).toBe(true);
  });
});
