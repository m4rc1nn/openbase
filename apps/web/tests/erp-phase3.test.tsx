import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import {
  OrderStatus,
  PaymentStatus,
  type AuthenticatedUser,
  type OrderSummary,
} from "@openbase/contracts";
import enMessages from "../messages/en.json";
import { AuthProvider } from "@/components/layout/auth-context";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import { OrderBlockCard } from "@/features/orders/order-block-card";
import { StatusTransitionDialog } from "@/features/orders/status-transition-dialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/orders",
  useSearchParams: () => new URLSearchParams(),
}));

const TEST_USER: AuthenticatedUser = {
  id: "u-1",
  accountId: "acc-1",
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
  status: "ACTIVE",
  scopes: ["orders:read", "orders:write", "analytics:read"],
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: "2026-12-27T10:00:00.000Z",
};

function makeOrder(overrides: Partial<OrderSummary> = {}): OrderSummary {
  return {
    id: "ord-1",
    accountId: "acc-1",
    integrationId: "int-1",
    externalOrderId: "EXT-100",
    status: OrderStatus.PAID,
    paymentStatus: PaymentStatus.PAID,
    currency: "PLN",
    totalGross: "150.00",
    customerName: "Jan Kowalski",
    customerEmail: "jan@example.com",
    customerPhone: "+48500600700",
    invoiceAddress: null,
    pickupPointId: null,
    primaryItem: null,
    shipment: null,
    externalCreatedAt: null,
    metadata: {},
    deliveryAddress: {
      name: "Jan Kowalski",
      street: "Marszalkowska",
      buildingNumber: "1",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    },
    createdAt: "2026-12-27T10:00:00.000Z",
    updatedAt: "2026-12-27T10:00:00.000Z",
    itemsCount: 1,
    totalUnits: 1,
    itemsPreview: [
      {
        name: "Coffee 1kg",
        sku: "COF-1",
        quantity: 1,
        unitPriceGross: "100.00",
        imageUrl: null,
      },
    ],
    ...overrides,
  };
}

function Providers({ children }: { readonly children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthProvider
          user={TEST_USER}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          {children}
        </AuthProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

describe("Phase 3 fulfillment safety and accuracy", () => {
  it("resets reason and safety acknowledgement checkboxes when reopened", () => {
    const order1 = makeOrder({
      id: "ord-conflict-1",
      status: OrderStatus.PACKED,
      shipment: null,
      metadata: {
        marketplaceConflict: {
          type: "CANCELLED_ON_MARKETPLACE",
          existingStatus: "CANCELLED",
          incomingStatus: "PAID",
          detectedAt: "2026-12-27T10:00:00.000Z",
        },
      },
    });
    const order2 = makeOrder({
      id: "ord-conflict-2",
      status: OrderStatus.PACKED,
      shipment: null,
      metadata: {
        marketplaceConflict: {
          type: "CANCELLED_ON_MARKETPLACE",
          existingStatus: "CANCELLED",
          incomingStatus: "PAID",
          detectedAt: "2026-12-27T10:00:00.000Z",
        },
      },
    });

    const onOpenChange = vi.fn();
    const { rerender } = render(
      <Providers>
        <StatusTransitionDialog
          open
          onOpenChange={onOpenChange}
          targetStatus={OrderStatus.DISPATCHED}
          orderCount={1}
          orderLabel="EXT-1"
          targetOrders={[order1]}
          isPending={false}
          error={null}
          onConfirm={vi.fn()}
        />
      </Providers>,
    );

    const reasonInput = screen.getByLabelText(/Reason/i) as HTMLTextAreaElement;
    fireEvent.change(reasonInput, { target: { value: "Previous order note" } });
    for (const cb of screen.getAllByRole("checkbox")) {
      fireEvent.click(cb);
    }

    // Parent closes directly without going through dialog onOpenChange
    rerender(
      <Providers>
        <StatusTransitionDialog
          open={false}
          onOpenChange={onOpenChange}
          targetStatus={OrderStatus.DISPATCHED}
          orderCount={1}
          orderLabel="EXT-1"
          targetOrders={[order1]}
          isPending={false}
          error={null}
          onConfirm={vi.fn()}
        />
      </Providers>,
    );

    rerender(
      <Providers>
        <StatusTransitionDialog
          open
          onOpenChange={onOpenChange}
          targetStatus={OrderStatus.DISPATCHED}
          orderCount={1}
          orderLabel="EXT-2"
          targetOrders={[order2]}
          isPending={false}
          error={null}
          onConfirm={vi.fn()}
        />
      </Providers>,
    );

    expect(
      (screen.getByLabelText(/Reason/i) as HTMLTextAreaElement).value,
    ).toBe("");
    for (const cb of screen.getAllByRole("checkbox")) {
      expect(cb.getAttribute("aria-checked")).toBe("false");
    }
  });

  it("translates marketplace conflict status and hides shipmentId inside technical details", () => {
    const order = makeOrder({
      metadata: {
        marketplaceConflict: {
          type: "CANCELLED_ON_MARKETPLACE",
          existingStatus: "PACKED",
          incomingStatus: "CANCELLED",
          detectedAt: "2026-12-27T10:00:00.000Z",
        },
        compensationFailure: {
          shipmentId: "11111111-2222-3333-4444-555555555555",
          error: "Courier API timeout",
          occurredAt: "2026-12-27T10:00:00.000Z",
        },
      },
    });

    render(
      <Providers>
        <OrderSafetyBanners order={order} />
      </Providers>,
    );

    expect(screen.getByText(/Packed/i)).toBeTruthy();
    expect(screen.queryByText(/PACKED/)).toBeNull();
    const detailsEl = screen.getByText("Technical details").closest("details");
    expect(detailsEl?.open).toBe(false);
    expect(
      screen.getByText("11111111-2222-3333-4444-555555555555"),
    ).toBeTruthy();
  });

  it("does not infer bogus shipping cost when itemsPreview is truncated", () => {
    const truncatedOrder = makeOrder({
      totalGross: "350.00",
      itemsCount: 3,
      totalUnits: 3,
      itemsPreview: [
        {
          name: "Only First Item",
          sku: "ONE",
          quantity: 1,
          unitPriceGross: "100.00",
          imageUrl: null,
        },
      ],
    });

    render(
      <Providers>
        <OrderBlockCard
          order={truncatedOrder}
          isSelected={false}
          onToggleSelect={vi.fn()}
        />
      </Providers>,
    );

    expect(screen.queryByText(/250\.00/)).toBeNull();
    expect(screen.queryByText("No shipment yet")).toBeNull();
  });
});
