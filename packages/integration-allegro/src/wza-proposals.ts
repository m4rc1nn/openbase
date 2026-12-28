import type { CourierDeliveryProposalsResult } from "@openbase/integrations-core";
import type { AllegroDeliveryProposalsResponse } from "./schemas/index";

/**
 * Maps Allegro's raw `/shipment-management/delivery-proposals/{orderId}`
 * payload into the provider-agnostic `CourierDeliveryProposalsResult` contract.
 */
export function mapAllegroDeliveryProposals(
  rawProposals: AllegroDeliveryProposalsResponse,
): CourierDeliveryProposalsResult {
  const deliveryOptions = (rawProposals.deliveryOptions ?? []).map((opt) => ({
    deliveryMethodId: opt.deliveryMethodId ?? opt.id?.deliveryMethodId ?? null,
    credentialsId: opt.credentialsId ?? opt.id?.credentialsId ?? null,
    name: opt.name ?? null,
    carrierId: opt.carrierId ?? null,
    owner: opt.owner ?? null,
    packageTypes: opt.packageTypes ?? [],
    additionalServices: (opt.additionalServices ?? []).map((svc) => ({
      id: svc.id,
      name: svc.name ?? null,
      description: svc.description ?? null,
    })),
    additionalProperties: (opt.additionalProperties ?? []).map((prop) => ({
      id: prop.id,
      name: prop.name ?? null,
      description: prop.description ?? null,
      required: prop.required ?? false,
      options: prop.options ?? [],
    })),
    cashOnDeliveryLimit: opt.cashOnDelivery?.limit
      ? {
          amount: String(opt.cashOnDelivery.limit.amount ?? ""),
          currency: String(opt.cashOnDelivery.limit.currency ?? "PLN"),
        }
      : null,
    forceRequireIban: opt.cashOnDelivery?.forceRequireIban ?? false,
    insuranceLimit: opt.insurance?.limit
      ? {
          amount: String(opt.insurance.limit.amount ?? ""),
          currency: String(opt.insurance.limit.currency ?? "PLN"),
        }
      : null,
  }));

  const suggested = rawProposals.suggestedInput;
  const suggestedMethodId = suggested?.deliveryMethodId ?? null;
  const matchedOption = suggestedMethodId
    ? deliveryOptions.find((o) => o.deliveryMethodId === suggestedMethodId)
    : deliveryOptions[0];

  return {
    supportsMultiPackage: matchedOption?.carrierId?.toUpperCase() === "DPD",
    suggestedInput: {
      deliveryMethodId: suggestedMethodId,
      credentialsId: suggested?.credentialsId ?? null,
      cashOnDelivery: suggested?.cashOnDelivery
        ? {
            amount: String(suggested.cashOnDelivery.amount ?? ""),
            currency: String(suggested.cashOnDelivery.currency ?? "PLN"),
          }
        : null,
      insurance: suggested?.insurance
        ? {
            amount: String(suggested.insurance.amount ?? ""),
            currency: String(suggested.insurance.currency ?? "PLN"),
          }
        : null,
      additionalServices: suggested?.additionalServices ?? [],
      additionalProperties: suggested?.additionalProperties ?? {},
    },
    deliveryOptions,
  };
}
