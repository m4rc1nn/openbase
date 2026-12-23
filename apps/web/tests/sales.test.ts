import { it, expect } from "vitest";
import { range, totals, shift } from "@/features/sales/report";
it("uses calendar days across leap years and daylight saving", () => {
  const custom = { from: "", to: "" };
  expect(range("lastMonth", "2024-03-15", custom)).toEqual({
    from: "2024-02-01",
    to: "2024-02-29",
  });
  expect(shift("2026-03-30", -1)).toBe("2026-03-29");
  expect(range("week", "2026-01-02", custom).from).toBe("2025-12-27");
});
it("adds cents and weights average by order count", () => {
  const row = {
    previous: false,
    slot: 0,
    account: "a",
    currency: "PLN",
    gross: 0.1,
    orders: 1,
    units: 2,
    unpaid: 0,
    cancelled: 9,
  };
  expect(totals([row, { ...row, orders: 2, gross: 0.2 }])).toMatchObject({
    gross: 0.3,
    orders: 3,
    units: 4,
    cancelled: 18,
    average: 0.1,
  });
});
