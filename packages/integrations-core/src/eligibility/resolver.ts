import {
  CourierBindingMode,
  IntegrationStatus,
  IntegrationType,
  type CourierEligibilityReason,
  type EligibilityIntegrationRef,
} from "@openbase/contracts";
import {
  getBoundCourierDescriptorsForMarketplace,
  getCourierProviderDescriptor,
  resolveEffectiveParentIntegrationId,
} from "./descriptors";

export interface EvaluateCourierEligibilityInput {
  readonly courier: EligibilityIntegrationRef;
  readonly orderIntegration: EligibilityIntegrationRef | null | undefined;
  readonly orderIntegrationId?: string | null;
}

export interface CourierEligibilityEvaluation {
  readonly eligible: boolean;
  readonly reason: CourierEligibilityReason;
  readonly bindingMode: CourierBindingMode | null;
}

export interface ResolveEligibleCouriersInput<
  T extends EligibilityIntegrationRef,
> {
  readonly orderIntegration: EligibilityIntegrationRef | null | undefined;
  readonly orderIntegrationId?: string | null;
  readonly deliveryMethodId?: string | null;
  readonly couriers: readonly T[];
}

export interface ResolvedOrderCouriers<T extends EligibilityIntegrationRef> {
  readonly boundCouriers: readonly T[];
  readonly independentCouriers: readonly T[];
  readonly eligibleCouriers: readonly T[];
  readonly recommendedCourier: T | null;
  readonly hasSupportedBoundCourierProvider: boolean;
  readonly missingBoundCourierForChannel: boolean;
  readonly ineligible: readonly {
    readonly courier: T;
    readonly reason: CourierEligibilityReason;
  }[];
}

/**
 * Evaluates whether a single courier integration is eligible to fulfill an order
 * from a given marketplace integration.
 */
export function evaluateCourierEligibilityForOrder(
  input: EvaluateCourierEligibilityInput,
): CourierEligibilityEvaluation {
  const { courier, orderIntegration, orderIntegrationId } = input;
  const normalizedType = courier.type.trim().toUpperCase();
  if (normalizedType !== IntegrationType.COURIER) {
    return {
      eligible: false,
      reason: "NOT_A_COURIER",
      bindingMode: null,
    };
  }

  const descriptor = getCourierProviderDescriptor(courier.provider);
  const normalizedStatus = courier.status.trim().toUpperCase();
  if (normalizedStatus !== IntegrationStatus.ACTIVE) {
    return {
      eligible: false,
      reason: "INACTIVE_COURIER",
      bindingMode: descriptor.bindingMode,
    };
  }

  if (descriptor.bindingMode === CourierBindingMode.INDEPENDENT) {
    return {
      eligible: true,
      reason: "ELIGIBLE_INDEPENDENT",
      bindingMode: CourierBindingMode.INDEPENDENT,
    };
  }

  const parentId = resolveEffectiveParentIntegrationId(courier);
  if (!parentId) {
    return {
      eligible: false,
      reason: "MISSING_PARENT_LINK",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    };
  }

  const expectedOrderIntegrationId =
    typeof orderIntegrationId === "string" &&
    orderIntegrationId.trim().length > 0
      ? orderIntegrationId.trim()
      : null;

  if (
    !orderIntegration ||
    (expectedOrderIntegrationId !== null &&
      orderIntegration.id !== expectedOrderIntegrationId)
  ) {
    return {
      eligible: false,
      reason: "UNKNOWN_ORDER_SOURCE",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    };
  }

  if (
    orderIntegration.type.trim().toUpperCase() !==
      IntegrationType.MARKETPLACE ||
    (descriptor.requiredParentProvider &&
      orderIntegration.provider.trim().toUpperCase() !==
        descriptor.requiredParentProvider.toUpperCase())
  ) {
    return {
      eligible: false,
      reason: "PARENT_PROVIDER_MISMATCH",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    };
  }

  if (
    orderIntegration.status.trim().toUpperCase() !== IntegrationStatus.ACTIVE
  ) {
    return {
      eligible: false,
      reason: "PARENT_INACTIVE",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    };
  }

  if (parentId !== orderIntegration.id) {
    return {
      eligible: false,
      reason: "PARENT_MISMATCH",
      bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
    };
  }

  return {
    eligible: true,
    reason: "ELIGIBLE_BOUND",
    bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
  };
}

/**
 * Partitions all courier integrations into eligible (bound first, then independent)
 * and ineligible sets for a given order, and recommends the default courier.
 */
export function resolveEligibleCouriersForOrder<
  T extends EligibilityIntegrationRef,
>(input: ResolveEligibleCouriersInput<T>): ResolvedOrderCouriers<T> {
  const boundCouriers: T[] = [];
  const independentCouriers: T[] = [];
  const ineligible: Array<{
    readonly courier: T;
    readonly reason: CourierEligibilityReason;
  }> = [];

  for (const candidate of input.couriers) {
    if (candidate.type.trim().toUpperCase() !== IntegrationType.COURIER) {
      continue;
    }

    const evaluation = evaluateCourierEligibilityForOrder({
      courier: candidate,
      orderIntegration: input.orderIntegration,
      orderIntegrationId: input.orderIntegrationId,
    });

    if (evaluation.eligible) {
      if (evaluation.bindingMode === CourierBindingMode.MARKETPLACE_BOUND) {
        boundCouriers.push(candidate);
      } else {
        independentCouriers.push(candidate);
      }
    } else {
      ineligible.push({ courier: candidate, reason: evaluation.reason });
    }
  }

  const orderInt = input.orderIntegration;
  const hasSupportedBoundCourierProvider = Boolean(
    orderInt &&
    orderInt.type.trim().toUpperCase() === IntegrationType.MARKETPLACE &&
    orderInt.status.trim().toUpperCase() === IntegrationStatus.ACTIVE &&
    getBoundCourierDescriptorsForMarketplace(orderInt.provider).length > 0,
  );

  const eligibleCouriers = [...boundCouriers, ...independentCouriers];
  const supportedBoundCourier = boundCouriers.find((candidate) => {
    const descriptor = getCourierProviderDescriptor(candidate.provider);
    if (!descriptor.isDeliveryMethodSupported) {
      return true;
    }
    return descriptor.isDeliveryMethodSupported(input.deliveryMethodId);
  });
  const recommendedCourier =
    supportedBoundCourier ?? independentCouriers[0] ?? null;

  return {
    boundCouriers,
    independentCouriers,
    eligibleCouriers,
    recommendedCourier,
    hasSupportedBoundCourierProvider,
    missingBoundCourierForChannel:
      hasSupportedBoundCourierProvider && boundCouriers.length === 0,
    ineligible,
  };
}

/**
 * Returns a concise domain error message for an ineligible courier reason.
 */
export function formatCourierIneligibilityMessage(
  reason: CourierEligibilityReason,
): string {
  switch (reason) {
    case "NOT_A_COURIER":
      return "Selected integration is not a courier integration.";
    case "INACTIVE_COURIER":
      return "Selected courier integration is inactive and cannot be used to create shipments.";
    case "MISSING_PARENT_LINK":
      return "Selected marketplace-bound courier integration is missing its parent marketplace link.";
    case "UNKNOWN_ORDER_SOURCE":
      return "Cannot verify the order's source marketplace integration for a marketplace-bound courier.";
    case "PARENT_INACTIVE":
      return "The marketplace integration linked to this order and courier is not active.";
    case "PARENT_PROVIDER_MISMATCH":
      return "Selected courier integration only supports orders from its matching marketplace provider.";
    case "PARENT_MISMATCH":
      return "Selected courier integration is linked to a different marketplace account than this order.";
    case "ELIGIBLE_BOUND":
    case "ELIGIBLE_INDEPENDENT":
      return "Courier integration is eligible.";
  }
}
