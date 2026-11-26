import type { Metadata } from "next";
import { Plug } from "lucide-react";
import { EmptyState } from "@/components/openbase/empty-state";

export const metadata: Metadata = {
  title: "Integrations",
};

export default function IntegrationsPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Integrations
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure marketplace, courier, and invoicing connectors with
          encrypted credentials.
        </p>
      </div>

      <EmptyState
        icon={<Plug className="size-5" />}
        title="Integrations workspace foundation ready"
        description="The typed integrations client and BFF endpoints are connected. Connector onboarding and deactivation workflows will be delivered in Phase 7 Stage 3."
      />
    </div>
  );
}
