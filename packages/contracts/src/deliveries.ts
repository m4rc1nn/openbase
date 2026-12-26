import { Type, type Static } from "@sinclair/typebox";
import { CursorPageInfoSchema } from "./common";
import { IsoDateSchema } from "./inventory";

export const MAX_DELIVERY_ITEMS = 200;
export const MAX_PG_INT32 = 2147483647;

export const DELIVERY_STATUSES = ["DRAFT", "RECEIVED"] as const;
export enum DeliveryStatus {
  DRAFT = "DRAFT",
  RECEIVED = "RECEIVED",
}
export const DeliveryStatusSchema = Type.Enum(DeliveryStatus);

export const DeliveryTabCountsSchema = Type.Object(
  {
    all: Type.Integer({ minimum: 0 }),
    draft: Type.Integer({ minimum: 0 }),
    received: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type DeliveryTabCounts = Static<typeof DeliveryTabCountsSchema>;

export const DeliveryPreviewItemSchema = Type.Object(
  {
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    quantity: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type DeliveryPreviewItem = Static<typeof DeliveryPreviewItemSchema>;

export const DeliveryItemSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    deliveryId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    lotId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    quantity: Type.Integer({ minimum: 1 }),
    consumedQuantity: Type.Integer({ minimum: 0 }),
    remainingQuantity: Type.Integer({ minimum: 0 }),
    currentOnHand: Type.Integer({ minimum: 0 }),
    expiresAt: Type.Union([IsoDateSchema, Type.Null()]),
    unitPurchasePriceGross: Type.Union([Type.String(), Type.Null()]),
    currency: Type.String({ minLength: 3, maxLength: 8 }),
    sortOrder: Type.Integer({ minimum: 0 }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type DeliveryItem = Static<typeof DeliveryItemSchema>;

export const DeliverySummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    status: Type.Optional(DeliveryStatusSchema),
    number: Type.String(),
    plannedNumber: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    supplierName: Type.Union([Type.String(), Type.Null()]),
    externalDocumentNumber: Type.Union([Type.String(), Type.Null()]),
    plannedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    receivedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    notes: Type.Union([Type.String(), Type.Null()]),
    itemsCount: Type.Integer({ minimum: 0 }),
    totalQuantity: Type.Integer({ minimum: 0 }),
    consumedQuantity: Type.Integer({ minimum: 0 }),
    totalPurchaseGross: Type.Union([Type.String(), Type.Null()]),
    currency: Type.Union([Type.String(), Type.Null()]),
    previewItems: Type.Array(DeliveryPreviewItemSchema),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type DeliverySummary = Static<typeof DeliverySummarySchema>;

export const DeliveryDetailSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    status: Type.Optional(DeliveryStatusSchema),
    number: Type.String(),
    plannedNumber: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    supplierName: Type.Union([Type.String(), Type.Null()]),
    externalDocumentNumber: Type.Union([Type.String(), Type.Null()]),
    plannedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    receivedAt: Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    notes: Type.Union([Type.String(), Type.Null()]),
    itemsCount: Type.Integer({ minimum: 0 }),
    totalQuantity: Type.Integer({ minimum: 0 }),
    consumedQuantity: Type.Integer({ minimum: 0 }),
    totalPurchaseGross: Type.Union([Type.String(), Type.Null()]),
    currency: Type.Union([Type.String(), Type.Null()]),
    items: Type.Array(DeliveryItemSchema),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type DeliveryDetail = Static<typeof DeliveryDetailSchema>;

export const DeliveryPrefillVariantSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    onHand: Type.Integer(),
    reserved: Type.Integer(),
    sellable: Type.Integer(),
    purchasePriceGross: Type.Union([Type.String(), Type.Null()]),
    currency: Type.String({ minLength: 3, maxLength: 8 }),
  },
  { additionalProperties: false },
);
export type DeliveryPrefillVariant = Static<
  typeof DeliveryPrefillVariantSchema
>;

export const CreateDeliveryItemInputSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer({ minimum: 1, maximum: MAX_PG_INT32 }),
    expiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
    unitPurchasePriceGross: Type.Optional(
      Type.Union([
        Type.Number({ minimum: 0, maximum: 999999999.99 }),
        Type.Null(),
      ]),
    ),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 8 })),
  },
  { additionalProperties: false },
);
export type CreateDeliveryItemInput = Static<
  typeof CreateDeliveryItemInputSchema
>;

export const CreateDeliveryRequestSchema = Type.Object(
  {
    status: Type.Optional(DeliveryStatusSchema),
    supplierName: Type.Optional(
      Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
    ),
    externalDocumentNumber: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    plannedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    receivedAt: Type.Optional(Type.String({ format: "date-time" })),
    notes: Type.Optional(
      Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    ),
    updateVariantPurchasePrices: Type.Optional(Type.Boolean()),
    items: Type.Array(CreateDeliveryItemInputSchema, {
      minItems: 1,
      maxItems: MAX_DELIVERY_ITEMS,
    }),
  },
  { additionalProperties: false },
);
export type CreateDeliveryRequest = Static<typeof CreateDeliveryRequestSchema>;

export const UpdateDeliveryItemInputSchema = Type.Object(
  {
    id: Type.Optional(Type.String({ format: "uuid" })),
    variantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer({ minimum: 1, maximum: MAX_PG_INT32 }),
    expiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
    unitPurchasePriceGross: Type.Optional(
      Type.Union([
        Type.Number({ minimum: 0, maximum: 999999999.99 }),
        Type.Null(),
      ]),
    ),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 8 })),
    updateVariantPurchasePrice: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type UpdateDeliveryItemInput = Static<
  typeof UpdateDeliveryItemInputSchema
>;

export const UpdateDeliveryRequestSchema = Type.Object(
  {
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    supplierName: Type.Optional(
      Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
    ),
    externalDocumentNumber: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    plannedAt: Type.Optional(
      Type.Union([Type.String({ format: "date-time" }), Type.Null()]),
    ),
    receivedAt: Type.Optional(Type.String({ format: "date-time" })),
    notes: Type.Optional(
      Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    ),
    updateVariantPurchasePrices: Type.Optional(Type.Boolean()),
    items: Type.Array(UpdateDeliveryItemInputSchema, {
      minItems: 1,
      maxItems: MAX_DELIVERY_ITEMS,
    }),
  },
  { additionalProperties: false },
);
export type UpdateDeliveryRequest = Static<typeof UpdateDeliveryRequestSchema>;

export const ReceiveDeliveryRequestSchema = Type.Object(
  {
    expectedUpdatedAt: Type.String({ format: "date-time" }),
    supplierName: Type.Optional(
      Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
    ),
    externalDocumentNumber: Type.Optional(
      Type.Union([Type.String({ maxLength: 120 }), Type.Null()]),
    ),
    receivedAt: Type.Optional(Type.String({ format: "date-time" })),
    notes: Type.Optional(
      Type.Union([Type.String({ maxLength: 2000 }), Type.Null()]),
    ),
    updateVariantPurchasePrices: Type.Optional(Type.Boolean()),
    splitRemainingToDraft: Type.Optional(Type.Boolean()),
    items: Type.Array(UpdateDeliveryItemInputSchema, {
      minItems: 1,
      maxItems: MAX_DELIVERY_ITEMS,
    }),
  },
  { additionalProperties: false },
);
export type ReceiveDeliveryRequest = Static<
  typeof ReceiveDeliveryRequestSchema
>;

export const DeliveriesQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 500, default: 50 }),
    ),
    status: Type.Optional(DeliveryStatusSchema),
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    supplierName: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    receivedFrom: Type.Optional(Type.String({ format: "date-time" })),
    receivedTo: Type.Optional(Type.String({ format: "date-time" })),
  },
  { additionalProperties: false },
);
export type DeliveriesQuery = Static<typeof DeliveriesQuerySchema>;

export const ListDeliveriesResponseSchema = Type.Object(
  {
    data: Type.Array(DeliverySummarySchema),
    pageInfo: CursorPageInfoSchema,
    counts: Type.Optional(DeliveryTabCountsSchema),
  },
  { additionalProperties: false },
);
export type ListDeliveriesResponse = Static<
  typeof ListDeliveriesResponseSchema
>;

export const DeliverySuppliersResponseSchema = Type.Object(
  {
    data: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);
export type DeliverySuppliersResponse = Static<
  typeof DeliverySuppliersResponseSchema
>;

export const DeliveryPrefillQuerySchema = Type.Object(
  {
    productIds: Type.Optional(Type.String({ maxLength: 4000 })),
    variantIds: Type.Optional(Type.String({ maxLength: 4000 })),
  },
  { additionalProperties: false },
);
export type DeliveryPrefillQuery = Static<typeof DeliveryPrefillQuerySchema>;

export const DeliveryPrefillResponseSchema = Type.Object(
  {
    data: Type.Array(DeliveryPrefillVariantSchema),
  },
  { additionalProperties: false },
);
export type DeliveryPrefillResponse = Static<
  typeof DeliveryPrefillResponseSchema
>;
