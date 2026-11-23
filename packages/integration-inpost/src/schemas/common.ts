import { Type, type Static } from "@sinclair/typebox";

export const InPostGeoLocationSchema = Type.Object({
  latitude: Type.Number(),
  longitude: Type.Number(),
});
export type InPostGeoLocation = Static<typeof InPostGeoLocationSchema>;

export const InPostPointAddressSchema = Type.Object({
  street: Type.String(),
  building_number: Type.String(),
  city: Type.String(),
  post_code: Type.String(),
  country_code: Type.String(),
});
export type InPostPointAddress = Static<typeof InPostPointAddressSchema>;
