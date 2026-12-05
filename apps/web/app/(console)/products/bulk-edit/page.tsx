import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { BulkEditWorkspace } from "@/features/products/bulk-edit-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("products.bulkEdit");
  return {
    title: t("pageTitle"),
  };
}

function BulkEditFallback() {
  return (
    <div aria-busy="true" className="space-y-3">
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}

export default async function ProductsBulkEditPage() {
  const t = await getTranslations("products.bulkEdit");

  return (
    <div className="space-y-4">
      <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

      <Suspense fallback={<BulkEditFallback />}>
        <BulkEditWorkspace />
      </Suspense>
    </div>
  );
}
