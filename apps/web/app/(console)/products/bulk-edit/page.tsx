import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { BulkEditPageFallback } from "@/components/bulk-edit";
import { BulkEditWorkspace } from "@/features/products/bulk-edit-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("products.bulkEdit");
  return {
    title: t("pageTitle"),
  };
}

export default function ProductsBulkEditPage() {
  return (
    <Suspense fallback={<BulkEditPageFallback />}>
      <BulkEditWorkspace />
    </Suspense>
  );
}
