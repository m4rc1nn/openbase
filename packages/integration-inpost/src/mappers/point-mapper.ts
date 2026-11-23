import type { PickupPoint } from "@openbase/contracts";
import type { InPostPoint } from "../schemas/index.js";

export function mapInPostPointToPickupPoint(pt: InPostPoint): PickupPoint {
  return {
    id: pt.name,
    name: `Paczkomat InPost ${pt.name}`,
    address: {
      name: `Paczkomat ${pt.name}`,
      street: pt.address_details.street,
      buildingNumber: pt.address_details.building_number || "1",
      postalCode: pt.address_details.post_code,
      city: pt.address_details.city,
      countryCode: pt.address_details.country_code || "PL",
    },
    latitude: pt.location.latitude,
    longitude: pt.location.longitude,
    type: pt.type.includes("parcel_locker") ? "LOCKER" : "POP",
    description: pt.description,
  };
}
