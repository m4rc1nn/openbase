import { Type, type Static, type TSchema } from "@sinclair/typebox";

/**
 * Matches a value that is explicitly present as T or null.
 */
export const Nullable = <T extends TSchema>(schema: T) =>
  Type.Union([schema, Type.Null()]);

/**
 * Matches a property that may be omitted (undefined) or explicitly null.
 */
export const OptionalNullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

const OptionalNullableString = OptionalNullable(Type.String());

export const AllegroAddressSchema = Type.Object({
  firstName: OptionalNullableString,
  lastName: OptionalNullableString,
  street: OptionalNullableString,
  city: OptionalNullableString,
  zipCode: OptionalNullableString,
  countryCode: OptionalNullableString,
  companyName: OptionalNullableString,
  phoneNumber: OptionalNullableString,
});
export type AllegroAddress = Static<typeof AllegroAddressSchema>;

export const AllegroBuyerSchema = Type.Object({
  id: Type.String(),
  email: OptionalNullableString,
  login: Type.String(),
  firstName: OptionalNullableString,
  lastName: OptionalNullableString,
  companyName: OptionalNullableString,
  phoneNumber: OptionalNullableString,
  personalIdentity: OptionalNullableString,
});
export type AllegroBuyer = Static<typeof AllegroBuyerSchema>;

export const AllegroPriceSchema = Type.Object({
  amount: Type.String(),
  currency: Type.String(),
});
export type AllegroPrice = Static<typeof AllegroPriceSchema>;
