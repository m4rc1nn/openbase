import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { PackingStation } from "@/features/packing/packing-station";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("packingTitle"),
  };
}

export default async function PackingPage() {
  const t = await getTranslations("packing");

  return (
    <div className="space-y-4">
      <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

      <Suspense fallback={<Skeleton className="h-72 w-full rounded-xl" />}>
        <PackingStation />
      </Suspense>
    </div>
  );
}
