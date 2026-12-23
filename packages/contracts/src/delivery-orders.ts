import { Type, type Static } from "@sinclair/typebox";

export const CreateDeliveryOrderSchema = Type.Object(
  {
    supplierName: Type.Optional(
      Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
    ),
    expectedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    notes: Type.Optional(
      Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    ),
    items: Type.Array(
      Type.Object(
        {
          variantId: Type.String({ format: "uuid" }),
          quantity: Type.Integer({ minimum: 1, maximum: 2147483647 }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 200 },
    ),
  },
  { additionalProperties: false },
);
export type CreateDeliveryOrder = Static<typeof CreateDeliveryOrderSchema>;

export const DeliveryOrderItemSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    quantity: Type.Integer({ minimum: 1 }),
    receivedQuantity: Type.Integer({ minimum: 0 }),
    remainingQuantity: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type DeliveryOrderItem = Static<typeof DeliveryOrderItemSchema>;

export const DeliveryOrderSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    number: Type.String(),
    supplierName: Type.Union([Type.String(), Type.Null()]),
    expectedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    notes: Type.Union([Type.String(), Type.Null()]),
    status: Type.Union([
      Type.Literal("OPEN"),
      Type.Literal("PARTIALLY_RECEIVED"),
      Type.Literal("RECEIVED"),
    ]),
    items: Type.Array(DeliveryOrderItemSchema),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type DeliveryOrder = Static<typeof DeliveryOrderSchema>;
export const ListDeliveryOrdersSchema = Type.Object({
  data: Type.Array(DeliveryOrderSchema),
});
export type ListDeliveryOrders = Static<typeof ListDeliveryOrdersSchema>;

export const ReceiveDeliveryOrderSchema = Type.Object(
  {
    receivedAt: Type.Optional(Type.String({ format: "date-time" })),
    externalDocumentNumber: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    notes: Type.Optional(
      Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    ),
    items: Type.Array(
      Type.Object(
        {
          deliveryOrderItemId: Type.String({ format: "uuid" }),
          variantId: Type.String({ format: "uuid" }),
          quantity: Type.Integer({ minimum: 1, maximum: 2147483647 }),
          expiresAt: Type.Optional(
            Type.Union([Type.String({ format: "date" }), Type.Null()]),
          ),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 200 },
    ),
  },
  { additionalProperties: false },
);
export type ReceiveDeliveryOrder = Static<typeof ReceiveDeliveryOrderSchema>;
