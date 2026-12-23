import type { CreateShipmentPayload } from "@openbase/contracts";
import type { InPostShipmentRequest, InPostParcel } from "../schemas/index";

export function mapParcel(
  pkg: CreateShipmentPayload["packages"][number],
): InPostParcel {
  let template: "small" | "medium" | "large" = "medium";
  if (pkg.dimensions) {
    const height = pkg.dimensions.heightCm;
    if (height <= 8) template = "small";
    else if (height <= 19) template = "medium";
    else template = "large";
  }

  return {
    template,
    weight: {
      amount: pkg.weightKg,
      unit: "kg",
    },
  };
}

export function mapCreateShipmentToInPostRequest(
  payload: CreateShipmentPayload,
): InPostShipmentRequest {
  const isLocker = Boolean(payload.receiver.pickupPointId);

  const request: InPostShipmentRequest = {
    service: isLocker ? "inpost_locker_standard" : "inpost_courier_standard",
    receiver: {
      name: payload.receiver.name,
      company_name: payload.receiver.company,
      email: payload.receiver.email || "klient@example.com",
      phone: payload.receiver.phoneNumber || "+48000000000",
    },
    sender: {
      name: payload.sender.name,
      company_name: payload.sender.company,
      email: payload.sender.email,
      phone: payload.sender.phoneNumber,
      address: {
        street: payload.sender.street,
        building_number: payload.sender.buildingNumber,
        city: payload.sender.city,
        post_code: payload.sender.postalCode,
        country_code: payload.sender.countryCode,
      },
    },
    parcels: payload.packages.map(mapParcel),
    reference: payload.reference ?? payload.orderId,
  };

  if (isLocker && payload.receiver.pickupPointId) {
    request.custom_attributes = {
      target_point: payload.receiver.pickupPointId,
    };
  }

  if (payload.insuranceAmount && payload.insuranceAmount > 0) {
    request.insurance = {
      amount: payload.insuranceAmount,
      currency: "PLN",
    };
  }

  if (payload.codAmount && payload.codAmount > 0) {
    const codCurrency = (payload.codCurrency ?? "PLN").trim().toUpperCase();
    if (codCurrency !== "PLN") {
      throw new Error(
        `InPost ShipX COD supports only PLN currency, received '${codCurrency}'.`,
      );
    }
    request.cod = {
      amount: payload.codAmount,
      currency: "PLN",
    };
  }

  return request;
}
