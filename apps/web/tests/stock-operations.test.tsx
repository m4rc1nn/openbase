import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { it, vi, expect } from "vitest";
import Counts from "../app/(console)/inventory/counts/page";
import NewOrder from "../app/(console)/orders/new/page";
import messages from "../messages/pl.json";
const request = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/api/client", () => ({ apiRequest: request }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const product = {
  id: "test",
  name: "Czekolada",
  sku: "MILK",
  ean: "1234567",
  version: 2,
  onHand: 5,
  sellable: 2,
  priceCents: 250,
  currency: "PLN",
};
function show(page: React.ReactNode) {
  request.mockImplementation(async (path: string) =>
    path.endsWith("choices") ? [product] : [],
  );
  const client = new QueryClient();
  render(
    <NextIntlClientProvider locale="pl" messages={messages}>
      <QueryClientProvider client={client}>{page}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
function scan() {
  const field = screen.getByRole("searchbox", { name: /skan kodu/ });
  fireEvent.change(field, { target: { value: "1234567" } });
  fireEvent.keyDown(field, { key: "Enter" });
}
it("counts scans and requires explicit counts before posting", async () => {
  show(<Counts />);
  const full = screen.getByText("Pełna");
  await waitFor(() => expect(full.hasAttribute("disabled")).toBe(false));
  fireEvent.click(full);
  const post = await screen.findByText("Zatwierdź");
  expect(post.hasAttribute("disabled")).toBe(true);
  scan();
  scan();
  expect(
    (screen.getByLabelText("Stan faktyczny MILK") as HTMLInputElement).value,
  ).toBe("2");
  expect(screen.getByText("-3")).toBeTruthy();
  expect(post.hasAttribute("disabled")).toBe(false);
});
it("adds scanned products and prevents overselling", async () => {
  show(<NewOrder />);
  const field = screen.getByRole("searchbox");
  fireEvent.change(field, { target: { value: "MILK" } });
  await screen.findByText(/Czekolada/);
  scan();
  scan();
  expect(screen.getByText(/5.00 PLN/)).toBeTruthy();
  const submit = screen.getByText(/Utwórz zamówienie/);
  expect(submit.hasAttribute("disabled")).toBe(false);
  scan();
  expect(submit.hasAttribute("disabled")).toBe(true);
});
