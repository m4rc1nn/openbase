"use client";

import { useMemo, useState } from "react";
import type { ProductListing, ProductVariant } from "@openbase/contracts";
import { Plus, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Button } from "@/components/ui/button";
import { useProductDetail } from "./use-products-queries";
import { VariantLotsList } from "./variant-lots-list";
import { VariantMovementsSection } from "./variant-movements-section";
import { VariantOffersList } from "./variant-offers-list";
import { VariantParametersList } from "./variant-parameters-list";
import { VariantReservationsList } from "./variant-reservations-list";
import { VariantSetsList } from "./variant-sets-list";
import { VariantStockCounters } from "./variant-stock-counters";

export type VariantExpandedTab = "offers" | "stock" | "sets" | "parameters";

export interface StorageVariantExpandedRowProps {
  readonly productId: string;
  readonly productName: string;
  readonly variant: ProductVariant;
  readonly listings?: readonly ProductListing[];
  readonly isLoading?: boolean;
  readonly initialTab?: VariantExpandedTab;
  readonly onAdjustStock: () => void;
  readonly onConnectOffer: () => void;
}

export function StorageVariantExpandedRow({
  productId,
  productName,
  variant,
  listings,
  isLoading = false,
  initialTab = "offers",
  onAdjustStock,
  onConnectOffer,
}: StorageVariantExpandedRowProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");
  const [activeTab, setActiveTab] = useState<VariantExpandedTab>(initialTab);
  const detailQuery = useProductDetail(
    listings === undefined ? productId : null,
  );

  const hydratedVariant = useMemo(
    () =>
      detailQuery.data?.product.variants.find((v) => v.id === variant.id) ??
      variant,
    [detailQuery.data?.product.variants, variant],
  );

  const variantListings = useMemo(() => {
    if (listings !== undefined) {
      return listings;
    }
    return (detailQuery.data?.listings ?? []).filter(
      (listing) => listing.variantId === variant.id,
    );
  }, [detailQuery.data?.listings, listings, variant.id]);

  const effectiveLoading =
    listings === undefined ? detailQuery.isLoading : isLoading;
  const offersCount =
    listings !== undefined || detailQuery.data
      ? variantListings.length
      : variant.listingsCount;
  const setsCount =
    hydratedVariant.usedInBundles?.length ??
    hydratedVariant.usedInBundlesCount ??
    0;

  return (
    <div className="space-y-4 p-4 text-xs md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "offers" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onConnectOffer}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{tExpanded("connectOffer")}</span>
            </Button>
          ) : null}
          {activeTab === "stock" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onAdjustStock}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" />
              <span>{t("adjustStock")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <UnderlineTabBar
        ariaLabel={tExpanded("variantDetailTabsAria")}
        items={[
          {
            id: "offers",
            label: tExpanded("tabs.offers", { count: offersCount }),
            active: activeTab === "offers",
            onSelect: () => setActiveTab("offers"),
          },
          {
            id: "stock",
            label: tExpanded("tabs.stock"),
            active: activeTab === "stock",
            onSelect: () => setActiveTab("stock"),
          },
          {
            id: "sets",
            label: tExpanded("tabs.sets", { count: setsCount }),
            active: activeTab === "sets",
            onSelect: () => setActiveTab("sets"),
          },
          {
            id: "parameters",
            label: tExpanded("tabs.parameters"),
            active: activeTab === "parameters",
            onSelect: () => setActiveTab("parameters"),
          },
        ]}
      />

      {activeTab === "offers" ? (
        <VariantOffersList
          productId={productId}
          variant={hydratedVariant}
          listings={variantListings}
          isLoading={effectiveLoading}
        />
      ) : activeTab === "sets" ? (
        <VariantSetsList
          variant={hydratedVariant}
          isLoading={effectiveLoading}
        />
      ) : activeTab === "parameters" ? (
        <VariantParametersList attributes={hydratedVariant.attributes} />
      ) : (
        <div className="space-y-4">
          <VariantStockCounters variant={hydratedVariant} />
          <div className="border-t pt-3">
            <VariantLotsList
              variantId={variant.id}
              variantSku={variant.sku}
              plannedIncomingQuantity={variant.plannedIncomingQuantity}
            />
          </div>
          <div className="border-t pt-3">
            <VariantReservationsList
              variantId={variant.id}
              totalReserved={hydratedVariant.totalReserved}
            />
          </div>
          <div className="border-t pt-3">
            <VariantMovementsSection variantId={variant.id} limit={10} />
          </div>
        </div>
      )}
    </div>
  );
}
