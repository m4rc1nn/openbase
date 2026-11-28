import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MarketplaceOffersWorkspace } from "@/features/marketplace-offers/marketplace-offers-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("marketplaceOffersTitle"),
  };
}

function MarketplaceOffersFallback() {
  return (
    <div aria-busy="true" className="space-y-3">
      <Skeleton className="h-20 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export default async function MarketplaceOffersPage() {
  const t = await getTranslations("marketplaceOffers");

  return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

        <Suspense fallback={<MarketplaceOffersFallback />}>
          <MarketplaceOffersWorkspace />
        </Suspense>
      </div>
      );
}
