import { Type, type Static } from "@sinclair/typebox";

export const UuidParamSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
export type UuidParam = Static<typeof UuidParamSchema>;

export const CursorPaginationQuerySchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    limit: Type.Optional(
      Type.Integer({ minimum: 1, maximum: 100, default: 50 }),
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

export const ProblemDetailsSchema = Type.Object(
  {
    type: Type.String({ format: "uri" }),
    title: Type.String(),
    status: Type.Integer(),
    detail: Type.Optional(Type.String()),
    instance: Type.Optional(Type.String()),
    correlationId: Type.Optional(Type.String()),
    invalidParams: Type.Optional(
      Type.Array(
        Type.Object(
          {
            name: Type.String(),
            reason: Type.String(),
          },
          { additionalProperties: false },
        ),
      ),
    ),
  },
  { additionalProperties: false },
);
export type ProblemDetails = Static<typeof ProblemDetailsSchema>;
