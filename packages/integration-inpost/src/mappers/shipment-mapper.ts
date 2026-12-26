import type { CreateShipmentPayload } from "@openbase/contracts";
import type { InPostShipmentRequest, InPostParcel } from "../schemas/index";

function resolveLockerTemplate(
  dimensions: CreateShipmentPayload["packages"][number]["dimensions"],
): "small" | "medium" | "large" {
  if (!dimensions) {
    return "medium";
  }
  const sorted = [
    dimensions.lengthCm,
    dimensions.widthCm,
    dimensions.heightCm,
  ].sort((a, b) => a - b);
  const smallest = sorted[0] ?? 0;
  const middle = sorted[1] ?? 0;
  const largest = sorted[2] ?? 0;

  if (smallest <= 8 && middle <= 38 && largest <= 64) {
    return "small";
  }
  if (smallest <= 19 && middle <= 38 && largest <= 64) {
    return "medium";
  }
  if (smallest <= 41 && middle <= 38 && largest <= 64) {
    return "large";
  }
  throw new Error(
    `Parcel dimensions (${dimensions.lengthCm}x${dimensions.widthCm}x${dimensions.heightCm} cm) exceed InPost Paczkomat maximum limits (64x38x41 cm).`,
  );
}

export function mapParcel(
  pkg: CreateShipmentPayload["packages"][number],
  isLocker = true,
): InPostParcel {
  if (!isLocker && pkg.dimensions) {
    return {
      dimensions: {
        length: Math.max(1, Math.round(pkg.dimensions.lengthCm * 10)),
        width: Math.max(1, Math.round(pkg.dimensions.widthCm * 10)),
        height: Math.max(1, Math.round(pkg.dimensions.heightCm * 10)),
        unit: "mm",
      },
      weight: {
        amount: pkg.weightKg,
        unit: "kg",
      },
    };
  }

  return {
    template: resolveLockerTemplate(pkg.dimensions),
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
  const receiverEmail = payload.receiver.email?.trim();
  const receiverPhone = payload.receiver.phoneNumber?.trim();

  if (!receiverEmail) {
    throw new Error(
      `InPost shipment for order '${payload.orderId}' requires a receiver email address.`,
    );
  }
  if (!receiverPhone) {
    throw new Error(
      `InPost shipment for order '${payload.orderId}' requires a receiver phone number.`,
    );
  }

  const request: InPostShipmentRequest = {
    service: isLocker ? "inpost_locker_standard" : "inpost_courier_standard",
    receiver: {
      name: payload.receiver.name,
      company_name: payload.receiver.company,
      email: receiverEmail,
      phone: receiverPhone,
      ...(!isLocker
        ? {
            address: {
              street: payload.receiver.street,
              building_number: payload.receiver.buildingNumber,
              ...(payload.receiver.apartmentNumber
                ? { apartment_number: payload.receiver.apartmentNumber }
                : {}),
              city: payload.receiver.city,
              post_code: payload.receiver.postalCode,
              country_code: payload.receiver.countryCode,
            },
          }
        : {}),
    },
    sender: {
      name: payload.sender.name,
      company_name: payload.sender.company,
      email: payload.sender.email,
      phone: payload.sender.phoneNumber,
      address: {
        street: payload.sender.street,
        building_number: payload.sender.buildingNumber,
        ...(payload.sender.apartmentNumber
          ? { apartment_number: payload.sender.apartmentNumber }
          : {}),
        city: payload.sender.city,
        post_code: payload.sender.postalCode,
        country_code: payload.sender.countryCode,
      },
    },
    parcels: payload.packages.map((pkg) => mapParcel(pkg, isLocker)),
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
