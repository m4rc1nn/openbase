import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { BulkEditPageFallback } from "@/components/bulk-edit";
import { SetsBulkEditWorkspace } from "@/features/bundles/sets-bulk-edit-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("bundles.bulkEdit");
  return {
    title: t("pageTitle"),
  };
}

export default function SetsBulkEditPage() {
  return (
    <Suspense fallback={<BulkEditPageFallback />}>
      <SetsBulkEditWorkspace />
    </Suspense>
  );
}
