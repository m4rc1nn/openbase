import { Type, type Static } from "@sinclair/typebox";

export const AllegroAddressSchema = Type.Object({
  firstName: Type.String(),
  lastName: Type.String(),
  street: Type.String(),
  city: Type.String(),
  zipCode: Type.String(),
  countryCode: Type.String(),
  companyName: Type.Optional(Type.String()),
  phoneNumber: Type.Optional(Type.String()),
});
export type AllegroAddress = Static<typeof AllegroAddressSchema>;

export const AllegroBuyerSchema = Type.Object({
  id: Type.String(),
  email: Type.String(),
  login: Type.String(),
  firstName: Type.String(),
  lastName: Type.String(),
  companyName: Type.Optional(Type.String()),
  phoneNumber: Type.Optional(Type.String()),
  personalIdentity: Type.Optional(Type.String()),
});
export type AllegroBuyer = Static<typeof AllegroBuyerSchema>;

export const AllegroPriceSchema = Type.Object({
  amount: Type.String(),
  currency: Type.String(),
});
export type AllegroPrice = Static<typeof AllegroPriceSchema>;
