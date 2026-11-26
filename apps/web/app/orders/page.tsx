import type { Metadata } from "next";
import { ShoppingCart } from "lucide-react";
import { EmptyState } from "@/components/openbase/empty-state";

export const metadata: Metadata = {
  title: "Orders",
};

export default function OrdersPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Orders
        </h1>
        <p className="text-sm text-muted-foreground">
          Multi-channel order inbox, cursor pagination, and atomic status
          transitions.
        </p>
      </div>

      <EmptyState
        icon={<ShoppingCart className="size-5" />}
        title="Orders workspace foundation ready"
        description="The typed orders API client, query key factory, and BFF proxy routes are wired. The interactive Orders inbox and detail drawer will be delivered in Phase 7 Stage 2."
      />
    </div>
  );
}
