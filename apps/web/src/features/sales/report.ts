import type { SalesReport } from "@openbase/contracts";
export const periods = [
  "today",
  "yesterday",
  "week",
  "month",
  "thisMonth",
  "lastMonth",
  "custom",
] as const;
export function shift(day: string, n: number) {
  return new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
}
export function range(
  period: string,
  today: string,
  custom: { from: string; to: string },
) {
  const start = today.slice(0, 8) + "01";
  switch (period) {
    case "custom":
      return custom;
    case "yesterday":
      return { from: shift(today, -1), to: shift(today, -1) };
    case "lastMonth": {
      const to = shift(start, -1);
      return { from: to.slice(0, 8) + "01", to };
    }
    case "thisMonth":
      return { from: start, to: today };
    default:
      return {
        from: shift(
          today,
          period === "week" ? -6 : period === "month" ? -29 : 0,
        ),
        to: today,
      };
  }
}
type Rows = SalesReport["buckets"];
export function totals(rows: Rows) {
  let cents = 0,
    orders = 0,
    units = 0,
    unpaid = 0,
    cancelled = 0;
  for (const row of rows) {
    cents += Math.round(row.gross * 100);
    orders += row.orders;
    units += row.units;
    unpaid += Math.round(row.unpaid * 100);
    cancelled += Math.round(row.cancelled * 100);
  }
  return {
    gross: cents / 100,
    orders,
    units,
    average: orders ? cents / orders / 100 : 0,
    unpaid: unpaid / 100,
    cancelled: cancelled / 100,
  };
}
