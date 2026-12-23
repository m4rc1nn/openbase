import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "../messages/pl.json";
import { InventoryWorkspace } from "../src/features/inventory/inventory-workspace";

const state = vi.hoisted(() => ({
  params: "",
  levels: vi.fn(),
  lots: vi.fn(),
  movements: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.params),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../src/components/layout/auth-context", () => ({
  useAuth: () => ({ user: { scopes: ["inventory:read"] } }),
}));
vi.mock("../src/features/products/use-inventory-queries", () => ({
  useAdjustStockMutation: () => ({}),
  useInfiniteInventoryLevels: state.levels,
  useInventoryLots: state.lots,
  useInfiniteInventoryMovements: state.movements,
}));
function show(params: string) {
  state.params = params;
  state.levels.mockReturnValue({
    data: {
      pages: [
        {
          data: [
            {
              productName: "Mleko",
              variantId: "v1",
              productId: "p1",
              safetyStock: 2,
              expiring30: 6,
            },
          ],
        },
      ],
    },
  });
  state.movements.mockReturnValue({ data: { pages: [] } });
  state.lots.mockReturnValue({
    data: { totals: { expired: 3, month: 6 }, data: [], hasMore: true },
  });
  return render(
    <NextIntlClientProvider locale="pl" messages={messages}>
      <InventoryWorkspace />
    </NextIntlClientProvider>,
  );
}
it("links the 30 day quantity to the variant and sorts on the server", () => {
  show("");
  expect(screen.getByText("6 szt.").getAttribute("href")).toBe(
    "/inventory?view=lots&variantId=v1&expiry=30",
  );
  fireEvent.click(screen.getByRole("button", { name: /Ważność · 30 dni/ }));
  expect(state.levels).toHaveBeenLastCalledWith(
    expect.objectContaining({ sort: "expiring30", direction: "asc" }),
    true,
  );
});
it("resets pagination when switching expiry cards", () => {
  show("view=lots&variantId=v1&expiry=30");
  fireEvent.click(screen.getByText("Następna"));
  expect(state.lots).toHaveBeenLastCalledWith(
    expect.objectContaining({ offset: 100, expiry: "30" }),
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: /Przeterminowane/ }));
  expect(state.lots).toHaveBeenLastCalledWith(
    expect.objectContaining({ offset: 0, variantId: "v1", expiry: "expired" }),
    true,
  );
});
it("filters history by date and movement type", () => {
  show("view=movements");
  fireEvent.change(screen.getByLabelText("Od"), {
    target: { value: "2026-01-15" },
  });
  fireEvent.change(screen.getByLabelText("Wszystkie rodzaje ruchów"), {
    target: { value: "DISPATCH" },
  });
  expect(state.movements).toHaveBeenLastCalledWith(
    expect.objectContaining({ from: "2026-01-15", type: "DISPATCH" }),
    true,
  );
});
