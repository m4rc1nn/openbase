import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { BulkEditPageFallback } from "@/components/bulk-edit";
import { OffersBulkEditWorkspace } from "@/features/marketplace-offers/offers-bulk-edit-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketplaceOffers.bulkEdit");
  return {
    title: t("pageTitle"),
  };
}

export default function MarketplaceOffersBulkEditPage() {
  return (
    <Suspense fallback={<BulkEditPageFallback />}>
      <OffersBulkEditWorkspace />
    </Suspense>
  );
}
