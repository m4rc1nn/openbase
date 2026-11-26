import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { EmptyState } from "@/components/openbase/empty-state";

export const metadata: Metadata = {
  title: "API Keys",
};

export default function ApiKeysPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          API Keys
        </h1>
        <p className="text-sm text-muted-foreground">
          Issue scoped machine-to-machine API keys and revoke compromised
          credentials.
        </p>
      </div>

      <EmptyState
        icon={<KeyRound className="size-5" />}
        title="API keys workspace foundation ready"
        description="The typed API key management client is connected through the BFF proxy. Key issuance and revocation controls will be delivered in Phase 7 Stage 3."
      />
    </div>
  );
}
