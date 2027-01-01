import { Type, type Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders";

export const SHIPMENT_SOURCES = [
  "DIRECT_COURIER",
  "ALLEGRO_WZA",
  "ALLEGRO_EXISTING",
  "ERLI_SHIPPING",
  "ERLI_EXISTING",
] as const;
export type ShipmentSource = (typeof SHIPMENT_SOURCES)[number];
export const ShipmentSourceSchema = Type.Union([
  Type.Literal("DIRECT_COURIER"),
  Type.Literal("ALLEGRO_WZA"),
  Type.Literal("ALLEGRO_EXISTING"),
  Type.Literal("ERLI_SHIPPING"),
  Type.Literal("ERLI_EXISTING"),
]);

export function isBoundCourierShipmentSource(
  source: ShipmentSource | string | undefined,
): boolean {
  return source === "ALLEGRO_WZA" || source === "ERLI_SHIPPING";
}

export function isExistingMarketplaceShipmentSource(
  source: ShipmentSource | string | undefined,
): boolean {
  return source === "ALLEGRO_EXISTING" || source === "ERLI_EXISTING";
}

export function isMarketplaceManagedShipmentSource(
  source: ShipmentSource | string | undefined,
): boolean {
  return (
    isBoundCourierShipmentSource(source) ||
    isExistingMarketplaceShipmentSource(source)
  );
}

export const ShipmentPackageMetadataSchema = Type.Object(
  {
    packageIndex: Type.Optional(Type.Integer({ minimum: 0 })),
    shipmentId: Type.Optional(Type.String()),
    carrierId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    carrierWaybill: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    waybill: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  },
  { additionalProperties: false },
);
export type ShipmentPackageMetadata = Static<
  typeof ShipmentPackageMetadataSchema
>;

export const ShipmentPickupMetadataSchema = Type.Object(
  {
    commandId: Type.String(),
    pickupId: Type.Union([Type.String(), Type.Null()]),
    status: Type.String(),
    pickupTime: Type.Object(
      {
        date: Type.String(),
        minTime: Type.Optional(Type.String()),
        maxTime: Type.Optional(Type.String()),
      },
      { additionalProperties: false },
    ),
    address: AddressSchema,
    requestedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type ShipmentPickupMetadata = Static<
  typeof ShipmentPickupMetadataSchema
>;

export const ShipmentMetadataSchema = Type.Object(
  {
    source: ShipmentSourceSchema,
    wzaIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
    linkedMarketplaceIntegrationId: Type.Optional(
      Type.String({ format: "uuid" }),
    ),
    courierIntegrationId: Type.Optional(Type.String({ format: "uuid" })),
    carrierId: Type.Optional(Type.String()),
    createdShipmentIds: Type.Optional(Type.Array(Type.String())),
    createdByOperation: Type.Optional(Type.Boolean()),
    packages: Type.Optional(Type.Array(ShipmentPackageMetadataSchema)),
    pickup: Type.Optional(ShipmentPickupMetadataSchema),
  },
  { additionalProperties: false },
);
export type ShipmentMetadata = Static<typeof ShipmentMetadataSchema>;

export interface ParsedShipmentMetadata {
  readonly source: ShipmentSource;
  readonly createdShipmentIds: readonly string[];
  readonly packages: readonly ShipmentPackageMetadata[];
  readonly carrierId: string | null;
}

/**
 * Returns normalized views over a strongly typed `ShipmentMetadata` record.
 */
export function parseShipmentMetadata(
  meta: ShipmentMetadata,
): ParsedShipmentMetadata {
  return {
    source: meta.source,
    createdShipmentIds: (meta.createdShipmentIds ?? [])
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
    packages: meta.packages ?? [],
    carrierId: meta.carrierId?.trim() || null,
  };
}
