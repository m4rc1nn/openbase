import { Type, Static } from "@sinclair/typebox";

export const AddressSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  company: Type.Optional(Type.String()),
  street: Type.String({ minLength: 1 }),
  buildingNumber: Type.String({ minLength: 1 }),
  apartmentNumber: Type.Optional(Type.String()),
  postalCode: Type.String({ minLength: 1 }),
  city: Type.String({ minLength: 1 }),
  countryCode: Type.String({ minLength: 2, maxLength: 2, default: "PL" }),
  phoneNumber: Type.Optional(Type.String()),
  email: Type.Optional(Type.String({ format: "email" })),
  nip: Type.Optional(Type.String()), // Polish VAT ID
});
export type Address = Static<typeof AddressSchema>;

export const OrderStatusSchema = Type.Union([
  Type.Literal("NEW"),
  Type.Literal("PAID"),
  Type.Literal("PACKED"),
  Type.Literal("DISPATCHED"),
  Type.Literal("CANCELLED"),
  Type.Literal("RETURNED"),
]);
export type OrderStatus = Static<typeof OrderStatusSchema>;

export const PaymentStatusSchema = Type.Union([
  Type.Literal("UNPAID"),
  Type.Literal("PAID"),
  Type.Literal("REFUNDED"),
  Type.Literal("PARTIALLY_REFUNDED"),
]);
export type PaymentStatus = Static<typeof PaymentStatusSchema>;

export const OrderItemSchema = Type.Object({
  id: Type.String({ format: "uuid" }),
  orderId: Type.String({ format: "uuid" }),
  sku: Type.String(),
  ean: Type.Optional(Type.String()),
  name: Type.String({ minLength: 1 }),
  quantity: Type.Integer({ minimum: 1 }),
  unitPriceGross: Type.Number({ minimum: 0 }),
  vatRate: Type.Number({ minimum: 0, maximum: 100, default: 23 }),
  metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});
export type OrderItem = Static<typeof OrderItemSchema>;

export const OrderSchema = Type.Object({
  id: Type.String({ format: "uuid" }),
  accountId: Type.String({ format: "uuid" }),
  integrationId: Type.String({ format: "uuid" }),
  externalOrderId: Type.String({ minLength: 1 }),
  status: OrderStatusSchema,
  paymentStatus: PaymentStatusSchema,
  customerName: Type.String(),
  customerEmail: Type.String({ format: "email" }),
  customerPhone: Type.Optional(Type.String()),
  deliveryAddress: AddressSchema,
  invoiceAddress: Type.Optional(AddressSchema),
  pickupPointId: Type.Optional(Type.String()),
  totalGross: Type.Number({ minimum: 0 }),
  currency: Type.String({ minLength: 3, maxLength: 3, default: "PLN" }),
  items: Type.Array(OrderItemSchema),
  metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  externalCreatedAt: Type.Optional(Type.String({ format: "date-time" })),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  deletedAt: Type.Optional(Type.String({ format: "date-time" })),
});
export type Order = Static<typeof OrderSchema>;

export const CreateOrderRequestSchema = Type.Omit(OrderSchema, [
  "id",
  "createdAt",
  "updatedAt",
  "deletedAt",
]);
export type CreateOrderRequest = Static<typeof CreateOrderRequestSchema>;

export const BatchUpdateOrderStatusSchema = Type.Object({
  orderIds: Type.Array(Type.String({ format: "uuid" }), { minItems: 1 }),
  status: OrderStatusSchema,
});
export type BatchUpdateOrderStatus = Static<
  typeof BatchUpdateOrderStatusSchema
>;
