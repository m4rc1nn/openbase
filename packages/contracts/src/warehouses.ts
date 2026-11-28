import { Type, type Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders";

export const WarehouseSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    code: Type.String({ minLength: 1, maxLength: 32 }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    isDefault: Type.Boolean(),
    isActive: Type.Boolean(),
    address: Type.Union([AddressSchema, Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type Warehouse = Static<typeof WarehouseSchema>;

export const CreateWarehouseRequestSchema = Type.Object(
  {
    code: Type.String({
      minLength: 1,
      maxLength: 32,
      pattern: "^[A-Z0-9_-]+$",
    }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    isDefault: Type.Optional(Type.Boolean()),
    address: Type.Optional(AddressSchema),
  },
  { additionalProperties: false },
);
export type CreateWarehouseRequest = Static<
  typeof CreateWarehouseRequestSchema
>;

export const NullableWarehouseAddressSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    company: Type.Optional(Type.String()),
    street: Type.String({ minLength: 1 }),
    buildingNumber: Type.String({ minLength: 1 }),
    apartmentNumber: Type.Optional(Type.String()),
    postalCode: Type.String({ minLength: 1 }),
    city: Type.String({ minLength: 1 }),
    countryCode: Type.String({ minLength: 2, maxLength: 2 }),
    phoneNumber: Type.Optional(Type.String()),
    email: Type.Optional(Type.String({ format: "email" })),
    nip: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const UpdateWarehouseRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    isDefault: Type.Optional(Type.Boolean()),
    isActive: Type.Optional(Type.Boolean()),
    address: Type.Optional(
      Type.Union([NullableWarehouseAddressSchema, Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type UpdateWarehouseRequest = Static<
  typeof UpdateWarehouseRequestSchema
>;

export const ListWarehousesResponseSchema = Type.Object(
  {
    data: Type.Array(WarehouseSchema),
  },
  { additionalProperties: false },
);
export type ListWarehousesResponse = Static<
  typeof ListWarehousesResponseSchema
>;
