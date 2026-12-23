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
  DELIVERY = "DELIVERY",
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
    expiring30: Type.Optional(Type.Integer({ minimum: 0 })),
    soldLast30Days: Type.Integer({ minimum: 0 }),
    sellable: Type.Integer(),
    stockVersion: Type.Integer(),
    aggregateRevision: Type.Integer(),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type InventoryLevel = Static<typeof InventoryLevelSchema>;

const expiryFilter = Type.Optional(
  Type.Union([
    Type.Literal("expired"),
    Type.Literal("7"),
    Type.Literal("14"),
    Type.Literal("30"),
    Type.Literal("60"),
    Type.Literal("90"),
    Type.Literal("undated"),
  ]),
);
const inventorySearch = Type.Optional(
  Type.String({ minLength: 1, maxLength: 120 }),
);

export const InventoryLevelsQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    sku: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    search: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    expiry: expiryFilter,
    stock: Type.Optional(
      Type.Union([Type.Literal("low"), Type.Literal("empty")]),
    ),
    sort: Type.Optional(
      Type.Union([
        Type.Literal("productName"),
        Type.Literal("soldLast30Days"),
        Type.Literal("onHand"),
        Type.Literal("reserved"),
        Type.Literal("safetyStock"),
        Type.Literal("expiring30"),
      ]),
    ),
    direction: Type.Optional(
      Type.Union([Type.Literal("asc"), Type.Literal("desc")]),
    ),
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

export const ISO_DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
export const IsoDateSchema = Type.String({
  format: "date",
  pattern: ISO_DATE_PATTERN,
});

export function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export const SetStockAdjustmentRequestSchema = Type.Object(
  {
    mode: Type.Literal("SET"),
    variantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer({ minimum: 0 }),
    expectedStockVersion: Type.Integer({ minimum: 0 }),
    safetyStock: Type.Optional(Type.Integer({ minimum: 0 })),
    expiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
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
    lotId: Type.Optional(Type.String({ format: "uuid" })),
    expiredOnly: Type.Optional(Type.Boolean()),
    expectedLotUpdatedAt: Type.Optional(Type.String({ format: "date-time" })),
    movementType: Type.Union([
      Type.Literal(InventoryMovementType.ADJUSTMENT),
      Type.Literal(InventoryMovementType.RECEIPT),
      Type.Literal(InventoryMovementType.RETURN),
    ]),
    delta: Type.Integer(),
    expiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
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
    expiresAt: Type.Optional(Type.Union([IsoDateSchema, Type.Null()])),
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
    search: inventorySearch,
    from: Type.Optional(Type.String({ format: "date" })),
    to: Type.Optional(Type.String({ format: "date" })),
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

export const InventoryLotSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    variantId: Type.String({ format: "uuid" }),
    productName: Type.Optional(Type.String()),
    variantName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    sku: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    daysLeft: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
    sourceMovementId: Type.Union([
      Type.String({ format: "uuid" }),
      Type.Null(),
    ]),
    deliveryId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    deliveryItemId: Type.Optional(
      Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    ),
    deliveryNumber: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    isInherited: Type.Boolean(),
    receivedAt: Type.String({ format: "date-time" }),
    expiresAt: Type.Union([IsoDateSchema, Type.Null()]),
    initialQuantity: Type.Integer({ minimum: 1 }),
    remainingQuantity: Type.Integer({ minimum: 0 }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type InventoryLot = Static<typeof InventoryLotSchema>;

export const InventoryLotsQuerySchema = Type.Object(
  {
    variantId: Type.Optional(Type.String({ format: "uuid" })),
    activeOnly: Type.Optional(Type.Boolean({ default: true })),
    search: inventorySearch,
    expiry: expiryFilter,
    offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 2147483647 })),
    summary: Type.Optional(Type.Boolean()),
    depletedOnly: Type.Optional(Type.Boolean()),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
    ),
  },
  { additionalProperties: false },
);
export type InventoryLotsQuery = Static<typeof InventoryLotsQuerySchema>;

export const ListInventoryLotsResponseSchema = Type.Object(
  {
    data: Type.Array(InventoryLotSchema),
    hasMore: Type.Optional(Type.Boolean()),
    totals: Type.Optional(
      Type.Object({
        expired: Type.Integer(),
        week: Type.Integer(),
        fortnight: Type.Integer(),
        month: Type.Integer(),
        undated: Type.Integer(),
      }),
    ),
  },
  { additionalProperties: false },
);
export type ListInventoryLotsResponse = Static<
  typeof ListInventoryLotsResponseSchema
>;

export const UpdateInventoryLotRequestSchema = Type.Object(
  {
    expectedUpdatedAt: Type.Optional(Type.String({ format: "date-time" })),
    additionalLots: Type.Optional(
      Type.Array(
        Type.Object(
          {
            id: Type.String({ format: "uuid" }),
            expectedUpdatedAt: Type.String({ format: "date-time" }),
          },
          { additionalProperties: false },
        ),
        { minItems: 1, maxItems: 99 },
      ),
    ),
    splitOff: Type.Optional(
      Type.Array(
        Type.Object(
          {
            quantity: Type.Integer({ minimum: 1, maximum: 2147483647 }),
            expiresAt: Type.Union([IsoDateSchema, Type.Null()]),
          },
          { additionalProperties: false },
        ),
        { minItems: 1, maxItems: 99 },
      ),
    ),
    expiresAt: Type.Union([IsoDateSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type UpdateInventoryLotRequest = Static<
  typeof UpdateInventoryLotRequestSchema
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
