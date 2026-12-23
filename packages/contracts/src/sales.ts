import { Type, type Static } from "@sinclair/typebox";

export const SalesQuerySchema = Type.Object({
  from: Type.String({ format: "date" }),
  to: Type.String({ format: "date" }),
  integrationId: Type.Optional(Type.String({ format: "uuid" })),
  provider: Type.Optional(Type.String({ maxLength: 100 })),
});
export type SalesQuery = Static<typeof SalesQuerySchema>;
export const SalesReportSchema = Type.Object({
  queue: Type.Object({ due: Type.Integer(), unpaid: Type.Integer() }),
  asOf: Type.String(),
  comparisons: Type.Array(
    Type.Object({
      period: Type.Union([
        Type.Literal("weekAgo"),
        Type.Literal("monthAgo"),
        Type.Literal("thisMonth"),
        Type.Literal("priorMonth"),
      ]),
      currency: Type.String(),
      slot: Type.Integer(),
      gross: Type.Number(),
      orders: Type.Integer(),
    }),
  ),
  accounts: Type.Array(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
      provider: Type.String(),
    }),
  ),
  buckets: Type.Array(
    Type.Object({
      account: Type.String(),
      currency: Type.String(),
      slot: Type.Integer(),
      previous: Type.Boolean(),
      gross: Type.Number(),
      orders: Type.Integer(),
      units: Type.Integer(),
      unpaid: Type.Number(),
      cancelled: Type.Number(),
    }),
  ),
  products: Type.Array(
    Type.Object({
      currency: Type.String(),
      name: Type.String(),
      sku: Type.String(),
      gross: Type.Number(),
      prior: Type.Integer(),
      units: Type.Integer(),
    }),
  ),
});
export type SalesReport = Static<typeof SalesReportSchema>;
