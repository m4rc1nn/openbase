import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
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
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
          {t("pageTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("pageSubtitle")}</p>
      </div>

      <Suspense fallback={<MarketplaceOffersFallback />}>
        <MarketplaceOffersWorkspace />
      </Suspense>
    </div>
  );
}
