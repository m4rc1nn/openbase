import { describe, expect, it } from "vitest";
import {
  CourierBindingMode,
  IntegrationStatus,
  IntegrationType,
  type Integration,
  type ProviderManifest,
} from "@openbase/contracts";
import {
  buildCreatePayloadFromManifest,
  buildUpdatePayloadFromManifest,
  createInitialDeclarativeFormState,
  CUSTOM_PROVIDER_ID,
} from "../src/features/integrations/declarative-form-state";

const MARKETPLACE_ID = "018d4d7a-1234-7000-8000-000000000010";

const WZA_MANIFEST: ProviderManifest = {
  id: "ALLEGRO_WZA",
  displayName: "Wysyłam z Allegro",
  type: IntegrationType.COURIER,
  bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
  requiredParentProvider: "ALLEGRO",
  inheritsParentCredentials: true,
  maxActivePerParent: 1,
  auth: { modes: ["manual"] },
  capabilities: { supportsDeliveryProposals: true },
  fields: [
    {
      key: "parentIntegrationId",
      target: "parentIntegrationId",
      kind: "parent-integration",
      label: "Linked Allegro Marketplace",
      required: true,
      parentProvider: "ALLEGRO",
    },
    {
      key: "codIban",
      target: "config",
      kind: "text",
      label: "COD Payout IBAN",
      required: false,
    },
    {
      key: "senderAddress",
      target: "config",
      kind: "address",
      label: "Sender Address",
      required: false,
    },
  ],
};

describe("declarative-form-state", () => {
  it("builds bound courier create payload with LINKED_MARKETPLACE credentials", () => {
    const initial = createInitialDeclarativeFormState([WZA_MANIFEST], null);
    const result = buildCreatePayloadFromManifest(
      {
        ...initial,
        name: "My WzA",
        fieldValues: {
          ...initial.fieldValues,
          parentIntegrationId: MARKETPLACE_ID,
          codIban: "PL61109010140000071219812874",
        },
      },
      WZA_MANIFEST,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.provider).toBe("ALLEGRO_WZA");
      expect(result.payload.type).toBe(IntegrationType.COURIER);
      expect(result.payload.parentIntegrationId).toBe(MARKETPLACE_ID);
      expect(result.payload.credentials).toEqual({
        mode: "LINKED_MARKETPLACE",
        linkedMarketplaceIntegrationId: MARKETPLACE_ID,
      });
      expect(result.payload.config).toEqual({
        codIban: "PL61109010140000071219812874",
      });
    }
  });

  it("rejects missing required parentIntegrationId and invalid IBAN", () => {
    const initial = createInitialDeclarativeFormState([WZA_MANIFEST], null);
    const result = buildCreatePayloadFromManifest(
      {
        ...initial,
        name: "My WzA",
        fieldValues: {
          ...initial.fieldValues,
          parentIntegrationId: "",
          codIban: "PL00000000000000000000000000",
        },
      },
      WZA_MANIFEST,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors["parentIntegrationId"]).toBeDefined();
      expect(result.fieldErrors["codIban"]).toBeDefined();
    }
  });

  it("preserves existing config and omits empty secrets on edit", () => {
    const existing: Integration = {
      id: "018d4d7a-1234-7000-8000-000000000020",
      accountId: "018d4d7a-1234-7000-8000-000000000001",
      name: "Existing WzA",
      type: IntegrationType.COURIER,
      provider: "ALLEGRO_WZA",
      status: IntegrationStatus.ACTIVE,
      parentIntegrationId: MARKETPLACE_ID,
      config: { codIban: "PL61109010140000071219812874" },
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };

    const initial = createInitialDeclarativeFormState([WZA_MANIFEST], existing);
    const result = buildUpdatePayloadFromManifest(
      { ...initial, name: "Renamed WzA" },
      WZA_MANIFEST,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.name).toBe("Renamed WzA");
      expect(result.payload.parentIntegrationId).toBe(MARKETPLACE_ID);
      expect(result.payload.credentials).toBeUndefined();
      expect(result.payload.config).toEqual({
        codIban: "PL61109010140000071219812874",
      });
    }
  });

  it("supports custom provider JSON fallback", () => {
    const initial = createInitialDeclarativeFormState([], null);
    expect(initial.providerId).toBe(CUSTOM_PROVIDER_ID);

    const result = buildCreatePayloadFromManifest(
      {
        ...initial,
        name: "Custom API",
        customProvider: "my_erp",
        type: IntegrationType.INVOICE,
        customCredentialsJson: '{"apiKey":"secret-123"}',
        customConfigJson: '{"sandbox":true}',
      },
      null,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload).toEqual({
        name: "Custom API",
        type: IntegrationType.INVOICE,
        provider: "MY_ERP",
        credentials: { apiKey: "secret-123" },
        config: { sandbox: true },
      });
    }
  });
});
