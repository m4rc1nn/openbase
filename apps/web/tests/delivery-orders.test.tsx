import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DeliveryOrdersWorkspace } from "@/features/delivery-orders/delivery-orders-workspace";
import { createTestWrapper } from "./test-utils";
const receive = vi.hoisted(() => vi.fn());
vi.mock("@/components/layout/auth-context", () => ({
  useAuth: () => ({ user: { scopes: ["inventory:write", "inventory:read"] } }),
}));
vi.mock("@/lib/api/delivery-orders", () => ({
  listDeliveryOrders: async () => ({
    data: [
      {
        id: "doc",
        number: "ZD/2026/0001",
        status: "PARTIALLY_RECEIVED",
        createdAt: "2026-01-02T00:00:00Z",
        items: ["A", "B"].map((sku) => ({
          sku,
          id: sku,
          variantId: sku + "1",
          variantName: sku,
          productName: "Tea",
          quantity: 10,
          receivedQuantity: 4,
          remainingQuantity: 6,
        })),
      },
    ],
  }),
  receiveDeliveryOrder: receive,
}));
it("prints only the requested document and retries the same partial receipt safely", async () => {
  const print = vi.spyOn(window, "print").mockImplementation(() => {
    expect(document.querySelector(".delivery-print")?.textContent).toContain(
      "Tea · B",
    );
  });
  render(<DeliveryOrdersWorkspace />, {
    wrapper: createTestWrapper({ locale: "pl" }),
  });
  fireEvent.click(await screen.findByText("Drukuj"));
  expect(print).toHaveBeenCalledOnce();
  print.mockRestore();
  fireEvent.click(screen.getByText("Przyjmij"));
  const submit = await screen.findByText("Przyjmij do magazynu");
  const field = screen.getByRole("spinbutton", { name: /A · Przyjmowana/ });
  expect(submit.closest("button")?.disabled).toBe(true);
  fireEvent.change(field, { target: { value: "7" } });
  expect(submit.closest("button")?.disabled).toBe(true);
  fireEvent.change(field, { target: { value: "3" } });
  receive.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
  fireEvent.click(submit);
  await waitFor(() =>
    expect(receive).toHaveBeenCalledWith(
      "doc",
      {
        items: [
          {
            deliveryOrderItemId: "A",
            variantId: "A1",
            quantity: 3,
            expiresAt: null,
          },
        ],
      },
      expect.any(String),
    ),
  );
  await waitFor(() => expect(submit.closest("button")?.disabled).toBe(false));
  fireEvent.click(submit);
  await waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
  expect(receive.mock.calls[0]?.[2]).toEqual(receive.mock.calls[1]?.[2]);
});
