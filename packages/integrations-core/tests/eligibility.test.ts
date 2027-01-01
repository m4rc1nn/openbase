import { describe, expect, it } from "vitest";
import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationStatus,
  IntegrationType,
  type EligibilityIntegrationRef,
} from "@openbase/contracts";
import {
  evaluateCourierEligibilityForOrder,
  formatCourierIneligibilityMessage,
  getBoundCourierDescriptorsForMarketplace,
  getCourierBindingMode,
  getCourierProviderDescriptor,
  isMarketplaceBoundCourierProvider,
  resolveEffectiveParentIntegrationId,
  resolveEligibleCouriersForOrder,
} from "../src/eligibility/index";

const ALLEGRO_A: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000011",
  name: "Allegro Konto A",
  type: IntegrationType.MARKETPLACE,
  provider: CoreIntegrationProvider.ALLEGRO,
  status: IntegrationStatus.ACTIVE,
};

const ALLEGRO_B: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000012",
  name: "Allegro Konto B",
  type: IntegrationType.MARKETPLACE,
  provider: CoreIntegrationProvider.ALLEGRO,
  status: IntegrationStatus.ACTIVE,
};

const SHOPIFY_STORE: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000013",
  name: "Shopify EU",
  type: IntegrationType.MARKETPLACE,
  provider: "SHOPIFY",
  status: IntegrationStatus.ACTIVE,
};

const WZA_A: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000021",
  name: "WzA Konto A",
  type: IntegrationType.COURIER,
  provider: CoreIntegrationProvider.ALLEGRO_WZA,
  status: IntegrationStatus.ACTIVE,
  parentIntegrationId: ALLEGRO_A.id,
};

const WZA_B: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000022",
  name: "WzA Konto B",
  type: IntegrationType.COURIER,
  provider: CoreIntegrationProvider.ALLEGRO_WZA,
  status: IntegrationStatus.ACTIVE,
  parentIntegrationId: ALLEGRO_B.id,
};

const INPOST: EligibilityIntegrationRef = {
  id: "01900000-0000-7000-8000-000000000031",
  name: "InPost ShipX",
  type: IntegrationType.COURIER,
  provider: CoreIntegrationProvider.INPOST,
  status: IntegrationStatus.ACTIVE,
  parentIntegrationId: null,
};

describe("Courier Provider Descriptors & Eligibility", () => {
  it("classifies ALLEGRO_WZA as MARKETPLACE_BOUND and INPOST/custom as INDEPENDENT", () => {
    expect(getCourierProviderDescriptor("ALLEGRO_WZA")).toMatchObject({
      provider: "ALLEGRO_WZA",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
      requiredParentProvider: "ALLEGRO",
      inheritsParentCredentials: true,
      maxActivePerParent: 1,
    });
    expect(isMarketplaceBoundCourierProvider("allegro_wza")).toBe(true);
    expect(isMarketplaceBoundCourierProvider("INPOST")).toBe(false);
    expect(isMarketplaceBoundCourierProvider("DPD_CUSTOM")).toBe(false);

    expect(getCourierBindingMode("COURIER", "ALLEGRO_WZA")).toBe(
      CourierBindingMode.MARKETPLACE_BOUND,
    );
    expect(getCourierBindingMode("COURIER", "INPOST")).toBe(
      CourierBindingMode.INDEPENDENT,
    );
    expect(getCourierBindingMode("MARKETPLACE", "ALLEGRO")).toBeNull();
    expect(getBoundCourierDescriptorsForMarketplace("ALLEGRO")).toHaveLength(1);
    expect(getBoundCourierDescriptorsForMarketplace("SHOPIFY")).toHaveLength(0);
  });

  it("prefers parentIntegrationId over config.linkedMarketplaceIntegrationId", () => {
    expect(
      resolveEffectiveParentIntegrationId({
        parentIntegrationId: ALLEGRO_A.id,
        config: { linkedMarketplaceIntegrationId: ALLEGRO_B.id },
      }),
    ).toBe(ALLEGRO_A.id);

    expect(
      resolveEffectiveParentIntegrationId({
        parentIntegrationId: null,
        config: { linkedMarketplaceIntegrationId: ALLEGRO_B.id },
      }),
    ).toBe(ALLEGRO_B.id);
  });

  it("enforces strict 1-to-1 isolation across two Allegro accounts and two WzA integrations", () => {
    const resA = resolveEligibleCouriersForOrder({
      orderIntegration: ALLEGRO_A,
      orderIntegrationId: ALLEGRO_A.id,
      couriers: [INPOST, WZA_B, WZA_A],
    });

    expect(resA.boundCouriers.map((c) => c.id)).toEqual([WZA_A.id]);
    expect(resA.independentCouriers.map((c) => c.id)).toEqual([INPOST.id]);
    expect(resA.eligibleCouriers.map((c) => c.id)).toEqual([
      WZA_A.id,
      INPOST.id,
    ]);
    expect(resA.recommendedCourier?.id).toBe(WZA_A.id);
    expect(resA.missingBoundCourierForChannel).toBe(false);
    expect(resA.ineligible).toEqual([
      { courier: WZA_B, reason: "PARENT_MISMATCH" },
    ]);

    const resB = resolveEligibleCouriersForOrder({
      orderIntegration: ALLEGRO_B,
      orderIntegrationId: ALLEGRO_B.id,
      couriers: [INPOST, WZA_B, WZA_A],
    });

    expect(resB.eligibleCouriers.map((c) => c.id)).toEqual([
      WZA_B.id,
      INPOST.id,
    ]);
    expect(resB.recommendedCourier?.id).toBe(WZA_B.id);
  });

  it("excludes all WzA integrations for non-Allegro channels while allowing independent couriers", () => {
    const res = resolveEligibleCouriersForOrder({
      orderIntegration: SHOPIFY_STORE,
      orderIntegrationId: SHOPIFY_STORE.id,
      couriers: [WZA_A, WZA_B, INPOST],
    });

    expect(res.boundCouriers).toEqual([]);
    expect(res.eligibleCouriers.map((c) => c.id)).toEqual([INPOST.id]);
    expect(res.recommendedCourier?.id).toBe(INPOST.id);
    expect(res.hasSupportedBoundCourierProvider).toBe(false);
    expect(res.missingBoundCourierForChannel).toBe(false);
    expect(res.ineligible).toEqual([
      { courier: WZA_A, reason: "PARENT_PROVIDER_MISMATCH" },
      { courier: WZA_B, reason: "PARENT_PROVIDER_MISMATCH" },
    ]);
  });

  it("never falls back to WzA when orderIntegration is unknown or missing", () => {
    const res = resolveEligibleCouriersForOrder({
      orderIntegration: null,
      orderIntegrationId: ALLEGRO_A.id,
      couriers: [WZA_A, INPOST],
    });

    expect(res.boundCouriers).toEqual([]);
    expect(res.eligibleCouriers.map((c) => c.id)).toEqual([INPOST.id]);
    expect(res.ineligible).toEqual([
      { courier: WZA_A, reason: "UNKNOWN_ORDER_SOURCE" },
    ]);
  });

  it("flags missingBoundCourierForChannel and recommends independent fallback when an Allegro account has no active WzA", () => {
    const res = resolveEligibleCouriersForOrder({
      orderIntegration: ALLEGRO_A,
      orderIntegrationId: ALLEGRO_A.id,
      couriers: [WZA_B, INPOST],
    });

    expect(res.hasSupportedBoundCourierProvider).toBe(true);
    expect(res.missingBoundCourierForChannel).toBe(true);
    expect(res.recommendedCourier?.id).toBe(INPOST.id);
  });

  it("rejects inactive courier and inactive parent marketplace", () => {
    const inactiveWza: EligibilityIntegrationRef = {
      ...WZA_A,
      status: IntegrationStatus.INACTIVE,
    };
    expect(
      evaluateCourierEligibilityForOrder({
        courier: inactiveWza,
        orderIntegration: ALLEGRO_A,
        orderIntegrationId: ALLEGRO_A.id,
      }),
    ).toEqual({
      eligible: false,
      reason: "INACTIVE_COURIER",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    });

    const inactiveParent: EligibilityIntegrationRef = {
      ...ALLEGRO_A,
      status: IntegrationStatus.INACTIVE,
    };
    const evalInactiveParent = evaluateCourierEligibilityForOrder({
      courier: WZA_A,
      orderIntegration: inactiveParent,
      orderIntegrationId: ALLEGRO_A.id,
    });
    expect(evalInactiveParent).toEqual({
      eligible: false,
      reason: "PARENT_INACTIVE",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    });
    expect(
      formatCourierIneligibilityMessage(evalInactiveParent.reason),
    ).toMatch(/not active/i);
  });

  it("enforces ERLI_SHIPPING binding and recommends it only for Erli-brokered delivery methods", () => {
    const erliA: EligibilityIntegrationRef = {
      id: "01900000-0000-7000-8000-000000000041",
      name: "Erli Konto A",
      type: IntegrationType.MARKETPLACE,
      provider: CoreIntegrationProvider.ERLI,
      status: IntegrationStatus.ACTIVE,
    };
    const erliShippingA: EligibilityIntegrationRef = {
      id: "01900000-0000-7000-8000-000000000051",
      name: "Przesyłki z ERLI A",
      type: IntegrationType.COURIER,
      provider: CoreIntegrationProvider.ERLI_SHIPPING,
      status: IntegrationStatus.ACTIVE,
      parentIntegrationId: erliA.id,
    };

    expect(getBoundCourierDescriptorsForMarketplace("ERLI")).toHaveLength(1);
    expect(
      evaluateCourierEligibilityForOrder({
        courier: erliShippingA,
        orderIntegration: erliA,
        orderIntegrationId: erliA.id,
      }).eligible,
    ).toBe(true);
    expect(
      evaluateCourierEligibilityForOrder({
        courier: erliShippingA,
        orderIntegration: ALLEGRO_A,
        orderIntegrationId: ALLEGRO_A.id,
      }),
    ).toEqual({
      eligible: false,
      reason: "PARENT_PROVIDER_MISMATCH",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    });

    const brokered = resolveEligibleCouriersForOrder({
      orderIntegration: erliA,
      orderIntegrationId: erliA.id,
      deliveryMethodId: "erliPaczkomat",
      couriers: [INPOST, erliShippingA],
    });
    expect(brokered.recommendedCourier?.id).toBe(erliShippingA.id);

    const ownCourier = resolveEligibleCouriersForOrder({
      orderIntegration: erliA,
      orderIntegrationId: erliA.id,
      deliveryMethodId: "inPost",
      couriers: [INPOST, erliShippingA],
    });
    expect(ownCourier.recommendedCourier?.id).toBe(INPOST.id);
    expect(ownCourier.eligibleCouriers.map((c) => c.id)).toEqual([
      erliShippingA.id,
      INPOST.id,
    ]);
  });
});
