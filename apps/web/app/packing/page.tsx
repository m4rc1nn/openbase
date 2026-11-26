import type { Metadata } from "next";
import { PackageCheck } from "lucide-react";
import { EmptyState } from "@/components/openbase/empty-state";

export const metadata: Metadata = {
  title: "Packing Station",
};

export default function PackingPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Packing Station
        </h1>
        <p className="text-sm text-muted-foreground">
          Keyboard-first barcode scanning, courier shipment dispatch, and
          streaming label downloads.
        </p>
      </div>

      <EmptyState
        icon={<PackageCheck className="size-5" />}
        title="Packing station foundation ready"
        description="Idempotent shipment dispatch, dispatch polling, and streaming label downloads are wired through the BFF proxy. The warehouse packing station UI will be delivered in Phase 7 Stage 3."
      />
    </div>
  );
}
