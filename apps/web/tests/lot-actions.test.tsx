import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "../messages/pl.json";
import {
  LotDialog,
  type LotAction,
} from "../src/features/inventory/lot-actions";
import {
  adjustInventoryStock,
  updateInventoryLot,
} from "../src/lib/api/inventory";
vi.mock("../src/lib/api/inventory", () => ({
  adjustInventoryStock: vi.fn(),
  updateInventoryLot: vi.fn(),
}));
const lot = {
  id: "lot",
  variantId: "variant",
  accountId: "account",
  sourceMovementId: null,
  isInherited: true,
  initialQuantity: 100,
  remainingQuantity: 100,
  createdAt: "2026-01-01",
  updatedAt: "2026-02-01T00:00:00.000Z",
  receivedAt: "2026-01-01",
  expiresAt: "2026-01-02",
  daysLeft: -1,
};
function show(action: LotAction) {
  const done = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={messages}>
        <LotDialog action={action} close={vi.fn()} done={done} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return done;
}
it("requires explicit confirmation and targets only the displayed lot", async () => {
  const done = show({ mode: "dispose", lot });
  expect(adjustInventoryStock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Zdejmij 100 szt."));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(adjustInventoryStock).toHaveBeenCalledWith(
    expect.objectContaining({
      lotId: "lot",
      delta: -100,
      expiredOnly: true,
      expectedLotUpdatedAt: lot.updatedAt,
    }),
    expect.any(String),
  );
});
it("keeps a positive remainder and submits only the split quantity", async () => {
  const done = show({ mode: "split", lot });
  const field = screen.getByLabelText("Ilość");
  fireEvent.change(field, { target: { value: "100" } });
  expect(screen.getByText("Zapisz zmiany").hasAttribute("disabled")).toBe(true);
  fireEvent.change(field, { target: { value: "70" } });
  expect(screen.getByText(/Termin obecnej partii \(30 szt/)).toBeTruthy();
  fireEvent.click(screen.getByText("Zapisz zmiany"));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(updateInventoryLot).toHaveBeenCalledWith(
    "lot",
    expect.objectContaining({ splitOff: [{ quantity: 70, expiresAt: null }] }),
  );
});
it("updates multiple lots in a single request", async () => {
  const done = show({ mode: "date", lot, others: [{ ...lot, id: "second" }] });
  fireEvent.change(screen.getByLabelText("Data ważności"), {
    target: { value: "2027-05-01" },
  });
  fireEvent.click(screen.getByText("Zapisz zmiany"));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(updateInventoryLot).toHaveBeenCalledWith("lot", {
    expiresAt: "2027-05-01",
    expectedUpdatedAt: lot.updatedAt,
    additionalLots: [{ id: "second", expectedUpdatedAt: lot.updatedAt }],
  });
});
