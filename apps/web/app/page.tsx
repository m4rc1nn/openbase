import type { Metadata } from "next";
import { SalesOverview } from "@/features/sales/sales-overview";
import { getTranslations } from "next-intl/server";
import { OperationsOverview } from "@/components/openbase/operations-overview";
import { PageHeader } from "@/components/openbase/page-header";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("overviewTitle"),
  };
}

export default async function OverviewPage() {
  const tOverview = await getTranslations("overview");
  return (
    <div className="space-y-6">
      <PageHeader
        title={tOverview("salesTitle")}
        description={tOverview("salesSubtitle")}
      />
      <SalesOverview />
      <details className="rounded-xl border bg-card/50 p-4">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
          {tOverview("readinessHeading")}
        </summary>
        <div className="mt-4">
          <OperationsOverview />
        </div>
      </details>
    </div>
  );
}
