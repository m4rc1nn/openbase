import { Type, type Static } from "@sinclair/typebox";

export const AUDIT_ACTOR_TYPES = [
  "USER",
  "API_KEY",
  "SYSTEM",
  "WORKFLOW",
  "WEBHOOK",
] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export const AuditActorTypeSchema = Type.Union([
  Type.Literal("USER"),
  Type.Literal("API_KEY"),
  Type.Literal("SYSTEM"),
  Type.Literal("WORKFLOW"),
  Type.Literal("WEBHOOK"),
]);

export function toAuditActorType(
  actorType: "user" | "api_key",
): "USER" | "API_KEY" {
  return actorType === "user" ? "USER" : "API_KEY";
}

export const SHIPMENT_STATUSES = [
  "CREATED",
  "CANCELLED",
  "IN_TRANSIT",
  "DELIVERED",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export const ShipmentStatusSchema = Type.Union([
  Type.Literal("CREATED"),
  Type.Literal("CANCELLED"),
  Type.Literal("IN_TRANSIT"),
  Type.Literal("DELIVERED"),
]);

export const UuidParamSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type UuidParam = Static<typeof UuidParamSchema>;

export const MAX_TABLE_PAGE_LIMIT = 500;
export const MAX_LOAD_ALL_ROWS = 2500;

export const CursorPaginationQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: MAX_TABLE_PAGE_LIMIT, default: 50 }),
    ),
  },
  { additionalProperties: false },
);
export type CursorPaginationQuery = Static<typeof CursorPaginationQuerySchema>;

export const CursorPageInfoSchema = Type.Object(
  {
    nextCursor: Type.Union([Type.String(), Type.Null()]),
    hasMore: Type.Boolean(),
    limit: Type.Integer(),
    totalCount: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type CursorPageInfo = Static<typeof CursorPageInfoSchema>;

export const PaginationQuerySchema = Type.Object(
  {
    page: Type.Optional(Type.Integer({ minimum: 1, default: 1 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 200, default: 50 }),
    ),
    sortBy: Type.Optional(Type.String({ default: "createdAt" })),
    sortOrder: Type.Optional(
      Type.Union([Type.Literal("asc"), Type.Literal("desc")], {
        default: "desc",
      }),
    ),
  },
  { additionalProperties: false },
);
export type PaginationQuery = Static<typeof PaginationQuerySchema>;

export const DateRangeQuerySchema = Type.Object(
  {
    from: Type.Optional(Type.String({ format: "date-time" })),
    to: Type.Optional(Type.String({ format: "date-time" })),
  },
  { additionalProperties: false },
);
export type DateRangeQuery = Static<typeof DateRangeQuerySchema>;
