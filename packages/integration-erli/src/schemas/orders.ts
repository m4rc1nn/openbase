import { Type, type Static, type TSchema } from "@sinclair/typebox";
import { createSchemaValidator } from "@openbase/integrations-core";

const Nullable = <T extends TSchema>(schema: T) =>
  Type.Union([schema, Type.Null()]);
const OptionalNullable = <T extends TSchema>(schema: T) =>
  Type.Optional(Nullable(schema));

export const ErliOrderStatusValues = [
  "pending",
  "purchased",
  "cancelled",
  "returned",
] as const;

export const ErliSellerStatusValues = [
  "created",
  "canceled",
  "readyToProcess",
  "inProgress",
  "sent",
  "readyToPickup",
  "received",
  "returned",
  "returningToSender",
  "unknown",
] as const;
export type ErliSellerStatus = (typeof ErliSellerStatusValues)[number];

export const ErliOrderAddressSchema = Type.Object({
  firstName: Type.String(),
  lastName: Type.String(),
  companyName: OptionalNullable(Type.String()),
  address: OptionalNullable(Type.String()),
  street: Type.String(),
  buildingNumber: Type.String(),
  flatNumber: OptionalNullable(Type.String()),
  addressLine2: OptionalNullable(Type.String()),
  city: Type.String(),
  country: Type.String(),
  zip: Type.String(),
  phone: OptionalNullable(Type.String()),
});
export type ErliOrderAddress = Static<typeof ErliOrderAddressSchema>;

export const ErliInvoiceAddressSchema = Type.Object({
  type: Type.Union([Type.Literal("company"), Type.Literal("person")]),
  address: OptionalNullable(Type.String()),
  street: Type.String(),
  buildingNumber: Type.String(),
  flatNumber: OptionalNullable(Type.String()),
  addressLine2: OptionalNullable(Type.String()),
  city: Type.String(),
  country: Type.String(),
  zip: Type.String(),
  firstName: OptionalNullable(Type.String()),
  lastName: OptionalNullable(Type.String()),
  companyName: OptionalNullable(Type.String()),
  nip: OptionalNullable(Type.String()),
});
export type ErliInvoiceAddress = Static<typeof ErliInvoiceAddressSchema>;

export const ErliOrderUserSchema = Type.Object({
  email: OptionalNullable(Type.String()),
  deliveryAddress: ErliOrderAddressSchema,
  invoiceAddress: OptionalNullable(ErliInvoiceAddressSchema),
});

export const ErliOrderItemSchema = Type.Object({
  id: Type.Integer(),
  externalId: Type.String(),
  quantity: Type.Integer(),
  unitPrice: Type.Integer(),
  unitPriceBeforeRebate: OptionalNullable(Type.Integer()),
  name: Type.String(),
  slug: Type.String(),
  ean: OptionalNullable(Type.String()),
  sku: OptionalNullable(Type.String()),
  taxRate: OptionalNullable(Type.String()),
  weight: OptionalNullable(Type.Number()),
  invoiceType: OptionalNullable(Type.String()),
});
export type ErliOrderItem = Static<typeof ErliOrderItemSchema>;

export const ErliOrderPickupPlaceSchema = Type.Object({
  id: OptionalNullable(Type.Integer()),
  externalId: OptionalNullable(Type.String()),
  heading: OptionalNullable(Type.String()),
  type: OptionalNullable(Type.String()),
  provider: OptionalNullable(Type.String()),
  name: OptionalNullable(Type.String()),
  description: OptionalNullable(Type.String()),
  address: OptionalNullable(Type.String()),
  city: OptionalNullable(Type.String()),
  country: OptionalNullable(Type.String()),
  zip: OptionalNullable(Type.String()),
  open24h: OptionalNullable(Type.Boolean()),
});

export const ErliOrderDeliverySchema = Type.Object({
  name: Type.String(),
  typeId: Type.String(),
  price: Type.Integer(),
  cod: Type.Boolean(),
  cancelled: OptionalNullable(Type.Integer()),
  currency: OptionalNullable(Type.String()),
  sourceMarket: OptionalNullable(Type.String()),
  targetMarket: OptionalNullable(Type.String()),
  pickupPlace: OptionalNullable(ErliOrderPickupPlaceSchema),
});

export const ErliOrderPaymentSchema = Type.Object({
  id: Type.Integer(),
  status: OptionalNullable(Type.String()),
});

export const ErliOrderPaymentMethodSchema = Type.Object({
  methodCode: Type.String(),
  methodName: Type.String(),
});

export const ErliOrderDeliveryTrackingSchema = Type.Object({
  status: Type.String(),
  trackingUrl: OptionalNullable(Type.String()),
  vendor: OptionalNullable(Type.String()),
  trackingNumber: OptionalNullable(Type.String()),
});

export const ErliOrderSchema = Type.Object({
  id: Type.String(),
  externalOrderId: OptionalNullable(Type.String()),
  status: Type.Union([
    Type.Literal("pending"),
    Type.Literal("purchased"),
    Type.Literal("cancelled"),
    Type.Literal("returned"),
  ]),
  user: OptionalNullable(ErliOrderUserSchema),
  items: Type.Array(ErliOrderItemSchema),
  delivery: ErliOrderDeliverySchema,
  comment: OptionalNullable(Type.String()),
  totalPrice: Type.Integer(),
  currency: Type.String(),
  market: Type.String(),
  sellerStatus: Type.String(),
  created: Type.String(),
  updated: Type.String(),
  purchasedAt: OptionalNullable(Type.String()),
  cursor: OptionalNullable(Type.String()),
  payment: OptionalNullable(ErliOrderPaymentSchema),
  paymentMethod: OptionalNullable(ErliOrderPaymentMethodSchema),
  deliveryTracking: OptionalNullable(ErliOrderDeliveryTrackingSchema),
});
export type ErliOrder = Static<typeof ErliOrderSchema>;

export const ErliOrdersSearchResponseSchema = Type.Array(ErliOrderSchema);
export type ErliOrdersSearchResponse = Static<
  typeof ErliOrdersSearchResponseSchema
>;

export const ErliOrderChangeItemSchema = Type.Object({
  id: Type.String(),
  type: Type.String(),
  payload: Type.Record(Type.String(), Type.Unknown()),
  created: Type.Optional(Type.String()),
});
export type ErliOrderChangeItem = Static<typeof ErliOrderChangeItemSchema>;

export const ErliOrderChangesResponseSchema = Type.Array(
  ErliOrderChangeItemSchema,
);

export const erliOrderValidator = createSchemaValidator(ErliOrderSchema);
export const erliOrdersSearchResponseValidator = createSchemaValidator(
  ErliOrdersSearchResponseSchema,
);
export const erliOrderChangesResponseValidator = createSchemaValidator(
  ErliOrderChangesResponseSchema,
);
