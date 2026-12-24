import { Type, type Static } from "@sinclair/typebox";
import { OrderItemBundleSnapshotSchema } from "./bundles";

export const AddressSchema = Type.Object(
  {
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
    nip: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type Address = Static<typeof AddressSchema>;

export enum OrderStatus {
  NEW = "NEW",
  PAID = "PAID",
  PACKED = "PACKED",
  DISPATCHED = "DISPATCHED",
  DELIVERED = "DELIVERED",
  CANCELLED = "CANCELLED",
  RETURNED = "RETURNED",
}
export const OrderStatusSchema = Type.Enum(OrderStatus);

export enum PaymentStatus {
  UNPAID = "UNPAID",
  PAID = "PAID",
  CASH_ON_DELIVERY = "CASH_ON_DELIVERY",
  REFUNDED = "REFUNDED",
  PARTIALLY_REFUNDED = "PARTIALLY_REFUNDED",
}
export const PaymentStatusSchema = Type.Enum(PaymentStatus);

export const OrderItemSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    sku: Type.String(),
    ean: Type.Optional(Type.String()),
    name: Type.String({ minLength: 1 }),
    quantity: Type.Integer({ minimum: 1 }),
    unitPriceGross: Type.Number({ minimum: 0 }),
    vatRate: Type.Number({ minimum: 0, maximum: 100, default: 23 }),
    metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type OrderItem = Static<typeof OrderItemSchema>;

export const OrderSchema = Type.Object(
  {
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
  },
  { additionalProperties: false },
);
export type Order = Static<typeof OrderSchema>;

export const CreateOrderRequestSchema = Type.Omit(
  OrderSchema,
  ["id", "createdAt", "updatedAt", "deletedAt"],
  { additionalProperties: false },
);
export type CreateOrderRequest = Static<typeof CreateOrderRequestSchema>;

export const BatchUpdateOrderStatusSchema = Type.Object(
  {
    orderIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
    }),
    status: OrderStatusSchema,
    reason: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  },
  { additionalProperties: false },
);
export type BatchUpdateOrderStatus = Static<
  typeof BatchUpdateOrderStatusSchema
>;

export const UpdateOrderStatusRequestSchema = Type.Object(
  {
    status: OrderStatusSchema,
    reason: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  },
  { additionalProperties: false },
);
export type UpdateOrderStatusRequest = Static<
  typeof UpdateOrderStatusRequestSchema
>;

export enum OrderStatusGroup {
  TO_SHIP = "TO_SHIP",
  UNPAID = "UNPAID",
  DISPATCHED = "DISPATCHED",
  DELIVERED = "DELIVERED",
  CANCELLED_RETURNED = "CANCELLED_RETURNED",
}
export const OrderStatusGroupSchema = Type.Enum(OrderStatusGroup);

export const OrderListQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 500, default: 50 }),
    ),
    status: Type.Optional(OrderStatusSchema),
    statusGroup: Type.Optional(OrderStatusGroupSchema),
    paymentStatus: Type.Optional(PaymentStatusSchema),
    integrationId: Type.Optional(Type.String({ format: "uuid" })),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    createdFrom: Type.Optional(Type.String({ minLength: 10, maxLength: 64 })),
    createdTo: Type.Optional(Type.String({ minLength: 10, maxLength: 64 })),
  },
  { additionalProperties: false },
);
export type OrderListQuery = Static<typeof OrderListQuerySchema>;

export const OrderStatusHistoryEntrySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    previousStatus: OrderStatusSchema,
    newStatus: OrderStatusSchema,
    actorId: Type.String(),
    actorType: Type.String(),
    actorName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    reason: Type.Union([Type.String(), Type.Null()]),
    correlationId: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type OrderStatusHistoryEntry = Static<
  typeof OrderStatusHistoryEntrySchema
>;

export const OrderPrimaryItemPreviewSchema = Type.Object(
  {
    name: Type.String(),
    sku: Type.String(),
    quantity: Type.Integer({ minimum: 1 }),
    unitPriceGross: Type.Optional(Type.String()),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type OrderPrimaryItemPreview = Static<
  typeof OrderPrimaryItemPreviewSchema
>;

export const OrderEstimatedMarginStatusSchema = Type.Union([
  Type.Literal("COMPLETE"),
  Type.Literal("ESTIMATED"),
  Type.Literal("PARTIAL"),
  Type.Literal("UNAVAILABLE"),
]);
export type OrderEstimatedMarginStatus = Static<
  typeof OrderEstimatedMarginStatusSchema
>;

export const OrderEstimatedMarginSummarySchema = Type.Object(
  {
    status: OrderEstimatedMarginStatusSchema,
    coveredItemCount: Type.Integer({ minimum: 0 }),
    totalItemCount: Type.Integer({ minimum: 0 }),
    coveredRevenue: Type.Number(),
    coveredCost: Type.Number(),
    estimatedProfit: Type.Number(),
    marginPercent: Type.Union([Type.Number(), Type.Null()]),
    isLossOrZero: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type OrderEstimatedMarginSummary = Static<
  typeof OrderEstimatedMarginSummarySchema
>;

export const OrderSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    integrationId: Type.String({ format: "uuid" }),
    externalOrderId: Type.String(),
    status: OrderStatusSchema,
    paymentStatus: PaymentStatusSchema,
    customerName: Type.String(),
    customerEmail: Type.String(),
    customerPhone: Type.Union([Type.String(), Type.Null()]),
    deliveryAddress: AddressSchema,
    invoiceAddress: Type.Union([AddressSchema, Type.Null()]),
    pickupPointId: Type.Union([Type.String(), Type.Null()]),
    totalGross: Type.String(),
    currency: Type.String(),
    itemsCount: Type.Optional(Type.Integer({ minimum: 0 })),
    totalUnits: Type.Optional(Type.Integer({ minimum: 0 })),
    primaryItem: Type.Optional(
      Type.Union([OrderPrimaryItemPreviewSchema, Type.Null()]),
    ),
    itemsPreview: Type.Optional(Type.Array(OrderPrimaryItemPreviewSchema)),
    estimatedMargin: Type.Optional(OrderEstimatedMarginSummarySchema),
    buyerLogin: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    deliveryMethod: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    hasInvoiceRequest: Type.Optional(Type.Boolean()),
    hasBuyerMessage: Type.Optional(Type.Boolean()),
    buyerMessage: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    dispatchDeadline: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    metadata: Type.Record(Type.String(), Type.Unknown()),
    externalCreatedAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    shipment: Type.Optional(
      Type.Union([
        Type.Object(
          {
            id: Type.String({ format: "uuid" }),
            carrier: Type.String(),
            trackingNumber: Type.String(),
            trackingUrl: Type.Union([Type.String(), Type.Null()]),
            status: Type.String(),
            labelFormat: Type.Union([Type.String(), Type.Null()]),
            hasLabel: Type.Boolean(),
          },
          { additionalProperties: false },
        ),
        Type.Null(),
      ]),
    ),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type OrderSummary = Static<typeof OrderSummarySchema>;

export const PurchasePriceSourceSchema = Type.Union([
  Type.Literal("SNAPSHOT"),
  Type.Literal("VARIANT_FALLBACK"),
  Type.Null(),
]);
export type PurchasePriceSource = Static<typeof PurchasePriceSourceSchema>;

export const OrderLineItemResponseSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    productId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    variantId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    name: Type.String(),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    quantity: Type.Integer(),
    unitPriceGross: Type.String(),
    unitPurchasePriceGross: Type.Optional(
      Type.Union([Type.String(), Type.Null()]),
    ),
    unitPurchasePriceCurrency: Type.Optional(
      Type.Union([Type.String(), Type.Null()]),
    ),
    purchasePriceSource: Type.Optional(PurchasePriceSourceSchema),
    vatRate: Type.String(),
    bundleSnapshot: Type.Optional(
      Type.Union([OrderItemBundleSnapshotSchema, Type.Null()]),
    ),
    metadata: Type.Record(Type.String(), Type.Unknown()),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type OrderLineItemResponse = Static<typeof OrderLineItemResponseSchema>;

export const OrderShipmentSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    carrier: Type.String(),
    trackingNumber: Type.String(),
    trackingUrl: Type.Union([Type.String(), Type.Null()]),
    status: Type.String(),
    labelFormat: Type.Union([Type.String(), Type.Null()]),
    hasLabel: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type OrderShipmentSummary = Static<typeof OrderShipmentSummarySchema>;

export const OrderDetailResponseSchema = Type.Object(
  {
    order: OrderSummarySchema,
    items: Type.Array(OrderLineItemResponseSchema),
    statusHistory: Type.Array(OrderStatusHistoryEntrySchema),
    shipment: Type.Optional(
      Type.Union([OrderShipmentSummarySchema, Type.Null()]),
    ),
  },
  { additionalProperties: false },
);
export type OrderDetailResponse = Static<typeof OrderDetailResponseSchema>;

export const OrderTabCountsSchema = Type.Object(
  {
    all: Type.Integer({ minimum: 0 }),
    toShip: Type.Integer({ minimum: 0 }),
    unpaid: Type.Integer({ minimum: 0 }),
    dispatched: Type.Integer({ minimum: 0 }),
    delivered: Type.Integer({ minimum: 0 }),
    cancelledReturned: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type OrderTabCounts = Static<typeof OrderTabCountsSchema>;

export const ListOrdersResponseSchema = Type.Object(
  {
    data: Type.Array(OrderSummarySchema),
    pageInfo: Type.Object(
      {
        nextCursor: Type.Union([Type.String(), Type.Null()]),
        hasMore: Type.Boolean(),
        limit: Type.Integer(),
        totalCount: Type.Optional(Type.Integer({ minimum: 0 })),
      },
      { additionalProperties: false },
    ),
    counts: Type.Optional(OrderTabCountsSchema),
  },
  { additionalProperties: false },
);
export type ListOrdersResponse = Static<typeof ListOrdersResponseSchema>;

export const BatchUpdateOrderStatusResponseSchema = Type.Object(
  {
    updatedCount: Type.Integer(),
    orders: Type.Array(OrderSummarySchema),
  },
  { additionalProperties: false },
);
export type BatchUpdateOrderStatusResponse = Static<
  typeof BatchUpdateOrderStatusResponseSchema
>;
