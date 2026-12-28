"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { StorageVariantRow } from "@openbase/contracts";
import { ArrowUpRight, Plus, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useProductDetail } from "./use-products-queries";
import { VariantLotsList } from "./variant-lots-list";
import { VariantMovementsSection } from "./variant-movements-section";
import { VariantOffersList } from "./variant-offers-list";
import { VariantReservationsList } from "./variant-reservations-list";
import { VariantSetsList } from "./variant-sets-list";
import { VariantStockCounters } from "./variant-stock-counters";

type VariantExpandedTab = "offers" | "stock" | "sets";

export interface StorageVariantExpandedRowProps {
  readonly variant: StorageVariantRow;
  readonly onAdjustStock: (variant: StorageVariantRow) => void;
  readonly onConnectOffer: (variant: StorageVariantRow) => void;
}

export function StorageVariantExpandedRow({
  variant,
  onAdjustStock,
  onConnectOffer,
}: StorageVariantExpandedRowProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");
  const [activeTab, setActiveTab] = useState<VariantExpandedTab>("offers");
  const detailQuery = useProductDetail(variant.productId);

  const hydratedVariant = useMemo(
    () =>
      detailQuery.data?.product.variants.find((v) => v.id === variant.id) ??
      variant,
    [detailQuery.data?.product.variants, variant],
  );

  const variantListings = useMemo(
    () =>
      (detailQuery.data?.listings ?? []).filter(
        (listing) => listing.variantId === variant.id,
      ),
    [detailQuery.data?.listings, variant.id],
  );

  const offersCount = detailQuery.data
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
          <span className="font-semibold text-foreground">
            {variant.productName} · {variant.name}
          </span>
          <span translate="no" className="font-mono text-muted-foreground">
            ({variant.sku})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "offers" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onConnectOffer(variant)}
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
              onClick={() => onAdjustStock(variant)}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" />
              <span>{t("adjustStock")}</span>
            </Button>
          ) : null}
          <Link
            href={`/products/${encodeURIComponent(variant.productId)}?variantId=${encodeURIComponent(variant.id)}&tab=${activeTab}`}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
          >
            <span>{tExpanded("openVariantWorkspace")}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </Link>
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
        ]}
      />

      {activeTab === "offers" ? (
        <VariantOffersList
          productId={variant.productId}
          variant={hydratedVariant}
          listings={variantListings}
          isLoading={detailQuery.isLoading}
        />
      ) : activeTab === "sets" ? (
        <VariantSetsList
          variant={hydratedVariant}
          isLoading={detailQuery.isLoading}
        />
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
