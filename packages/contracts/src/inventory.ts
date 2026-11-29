import { Type, type Static } from "@sinclair/typebox";
import { CursorPageInfoSchema } from "./common";

export enum InventoryMovementType {
  ADJUSTMENT = "ADJUSTMENT",
  RECEIPT = "RECEIPT",
  OPENING_BALANCE = "OPENING_BALANCE",
  RESERVATION = "RESERVATION",
  RELEASE = "RELEASE",
  DISPATCH = "DISPATCH",
  RETURN = "RETURN",
}
export const InventoryMovementTypeSchema = Type.Enum(InventoryMovementType);

export enum InventoryReferenceType {
  ORDER = "ORDER",
  MANUAL = "MANUAL",
  IMPORT = "IMPORT",
}
export const InventoryReferenceTypeSchema = Type.Enum(InventoryReferenceType);

export const InventoryLevelSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    onHand: Type.Integer(),
    reserved: Type.Integer(),
    unreserved: Type.Integer(),
    safetyStock: Type.Integer(),
    sellable: Type.Integer(),
    stockVersion: Type.Integer(),
    aggregateRevision: Type.Integer(),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type InventoryLevel = Static<typeof InventoryLevelSchema>;

export const InventoryLevelsQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    hasLowStock: Type.Optional(Type.Boolean()),
    hasShortage: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type InventoryLevelsQuery = Static<typeof InventoryLevelsQuerySchema>;

export const ListInventoryLevelsResponseSchema = Type.Object(
  {
    data: Type.Array(InventoryLevelSchema),
    pageInfo: CursorPageInfoSchema,
  },
  { additionalProperties: false },
);
export type ListInventoryLevelsResponse = Static<
  typeof ListInventoryLevelsResponseSchema
>;

export const SetStockAdjustmentRequestSchema = Type.Object(
  {
    mode: Type.Literal("SET"),
    variantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer({ minimum: 0 }),
    expectedStockVersion: Type.Integer({ minimum: 0 }),
    safetyStock: Type.Optional(Type.Integer({ minimum: 0 })),
    reason: Type.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);
export type SetStockAdjustmentRequest = Static<
  typeof SetStockAdjustmentRequestSchema
>;

export const DeltaStockAdjustmentRequestSchema = Type.Object(
  {
    mode: Type.Literal("DELTA"),
    variantId: Type.String({ format: "uuid" }),
    movementType: Type.Union([
      Type.Literal(InventoryMovementType.ADJUSTMENT),
      Type.Literal(InventoryMovementType.RECEIPT),
      Type.Literal(InventoryMovementType.RETURN),
    ]),
    delta: Type.Integer(),
    reason: Type.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);
export type DeltaStockAdjustmentRequest = Static<
  typeof DeltaStockAdjustmentRequestSchema
>;

export const StockAdjustmentRequestSchema = Type.Union([
  SetStockAdjustmentRequestSchema,
  DeltaStockAdjustmentRequestSchema,
]);
export type StockAdjustmentRequest = Static<
  typeof StockAdjustmentRequestSchema
>;

export const InventoryMovementSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productId: Type.Optional(Type.String({ format: "uuid" })),
    productName: Type.Optional(Type.String()),
    sku: Type.Optional(Type.String()),
    type: InventoryMovementTypeSchema,
    deltaOnHand: Type.Integer(),
    deltaReserved: Type.Integer(),
    resultingOnHand: Type.Integer(),
    resultingReserved: Type.Integer(),
    resultingStockVersion: Type.Integer(),
    resultingAggregateRevision: Type.Integer(),
    reason: Type.Union([Type.String(), Type.Null()]),
    referenceType: InventoryReferenceTypeSchema,
    referenceId: Type.Union([Type.String(), Type.Null()]),
    actorId: Type.String(),
    actorType: Type.String(),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type InventoryMovement = Static<typeof InventoryMovementSchema>;

export const StockAdjustmentResponseSchema = Type.Object(
  {
    level: InventoryLevelSchema,
    movement: InventoryMovementSchema,
    replayed: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type StockAdjustmentResponse = Static<
  typeof StockAdjustmentResponseSchema
>;

export const BulkStockAdjustmentRequestSchema = Type.Object(
  {
    items: Type.Array(StockAdjustmentRequestSchema, {
      minItems: 1,
      maxItems: 100,
    }),
  },
  { additionalProperties: false },
);
export type BulkStockAdjustmentRequest = Static<
  typeof BulkStockAdjustmentRequestSchema
>;

export const BulkStockAdjustmentItemResultSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    status: Type.Union([
      Type.Literal("APPLIED"),
      Type.Literal("CONFLICT"),
      Type.Literal("ERROR"),
    ]),
    level: Type.Optional(InventoryLevelSchema),
    error: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type BulkStockAdjustmentItemResult = Static<
  typeof BulkStockAdjustmentItemResultSchema
>;

export const BulkStockAdjustmentResponseSchema = Type.Object(
  {
    replayed: Type.Boolean(),
    appliedCount: Type.Integer(),
    conflictCount: Type.Integer(),
    errorCount: Type.Integer(),
    results: Type.Array(BulkStockAdjustmentItemResultSchema),
  },
  { additionalProperties: false },
);
export type BulkStockAdjustmentResponse = Static<
  typeof BulkStockAdjustmentResponseSchema
>;

export const InventoryMovementsQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    type: Type.Optional(InventoryMovementTypeSchema),
  },
  { additionalProperties: false },
);
export type InventoryMovementsQuery = Static<
  typeof InventoryMovementsQuerySchema
>;

export const ListInventoryMovementsResponseSchema = Type.Object(
  {
    data: Type.Array(InventoryMovementSchema),
    pageInfo: CursorPageInfoSchema,
  },
  { additionalProperties: false },
);
export type ListInventoryMovementsResponse = Static<
  typeof ListInventoryMovementsResponseSchema
>;

export const TriggerInventorySyncRequestSchema = Type.Object(
  {
    integrationId: Type.String({ format: "uuid" }),
    variantIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
      }),
    ),
    listingIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), {
        minItems: 1,
        maxItems: 100,
        uniqueItems: true,
      }),
    ),
  },
  { additionalProperties: false },
);
export type TriggerInventorySyncRequest = Static<
  typeof TriggerInventorySyncRequestSchema
>;

export const TriggerInventorySyncResponseSchema = Type.Object(
  {
    integrationId: Type.String({ format: "uuid" }),
    enqueuedListings: Type.Integer(),
  },
  { additionalProperties: false },
);
export type TriggerInventorySyncResponse = Static<
  typeof TriggerInventorySyncResponseSchema
>;

export const InventoryReservationSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    orderId: Type.String({ format: "uuid" }),
    orderItemId: Type.String({ format: "uuid" }),
    externalOrderId: Type.Optional(Type.String()),
    orderStatus: Type.Optional(Type.String()),
    variantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer(),
    status: Type.Union([
      Type.Literal("ACTIVE"),
      Type.Literal("RELEASED"),
      Type.Literal("FULFILLED"),
    ]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type InventoryReservation = Static<typeof InventoryReservationSchema>;

export const InventoryReservationsQuerySchema = Type.Object(
  {
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    status: Type.Optional(
      Type.Union([
        Type.Literal("ACTIVE"),
        Type.Literal("RELEASED"),
        Type.Literal("FULFILLED"),
      ]),
    ),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
  },
  { additionalProperties: false },
);
export type InventoryReservationsQuery = Static<
  typeof InventoryReservationsQuerySchema
>;

export const ListInventoryReservationsResponseSchema = Type.Object(
  {
    data: Type.Array(InventoryReservationSchema),
  },
  { additionalProperties: false },
);
export type ListInventoryReservationsResponse = Static<
  typeof ListInventoryReservationsResponseSchema
>;

export function computeUnreservedStock(
  onHand: number,
  reserved: number,
): number {
  return onHand - reserved;
}

export function computeSellableStock(
  onHand: number,
  reserved: number,
  safetyStock: number = 0,
): number {
  return Math.max(0, onHand - reserved - safetyStock);
}
