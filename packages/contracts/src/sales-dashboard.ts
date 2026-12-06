import { Type, type Static } from "@sinclair/typebox";

export const SalesDashboardSchema = Type.Object({
  asOf: Type.String(),
  dates: Type.Object({
    monthToDate: Type.String(),
    week: Type.String(),
    monthAgo: Type.String(),
    today: Type.String(),
    yesterday: Type.String(),
  }),
  periodTotals: Type.Array(
    Type.Object({
      period: Type.Union([
        Type.Literal("monthToDate"),
        Type.Literal("week"),
        Type.Literal("monthAgo"),
        Type.Literal("today"),
        Type.Literal("yesterday"),
      ]),
      account: Type.String(),
      currency: Type.String(),
      orders: Type.Integer(),
      gross: Type.Number(),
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
      today: Type.Boolean(),
      hour: Type.Integer(),
      orders: Type.Integer(),
      gross: Type.Number(),
    }),
  ),
  rising: Type.Union([
    Type.Null(),
    Type.Object({
      sku: Type.String(),
      name: Type.String(),
      current: Type.Integer(),
      previous: Type.Integer(),
    }),
  ]),
});
export type SalesDashboard = Static<typeof SalesDashboardSchema>;
