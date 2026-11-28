import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { InventoryWorkspace } from "@/features/inventory/inventory-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("inventoryTitle"),
  };
}

function InventoryWorkspaceFallback() {
  return (
    <div aria-busy="true" className="space-y-3">
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export default async function InventoryPage() {
  const t = await getTranslations("inventory");

  return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

        <Suspense fallback={<InventoryWorkspaceFallback />}>
          <InventoryWorkspace />
        </Suspense>
      </div>
      );
}
