"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ProductVariantKind,
  type ProductListing,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { ArrowUpRight, Layers, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { DataTable, createExpandColumn } from "@/components/data-table";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { computeVariantMargin } from "./margin";
import { useProductDetail } from "./use-products-queries";
import { ExpiryBadge } from "./expiry-badge";
import { VariantLotsList } from "./variant-lots-list";
import { VariantMovementsSection } from "./variant-movements-section";
import { VariantOffersList } from "./variant-offers-list";
import { VariantParametersList } from "./variant-parameters-list";
import { VariantRowActions } from "./variant-row-actions";
import { VariantSetsList } from "./variant-sets-list";
import { VariantStockCounters } from "./variant-stock-counters";

const columnHelper = createColumnHelper<ProductVariant>();

type VariantDetailTab = "offers" | "stock" | "sets" | "parameters";

export interface ProductExpandedRowProps {
  readonly product: ProductSummary;
  readonly onEditVariant: (
    product: ProductSummary,
    variant: ProductVariant,
  ) => void;
  readonly onDeleteVariant: (
    product: ProductSummary,
    variant: ProductVariant,
  ) => void;
  readonly onAdjustStock: (
    product: ProductSummary,
    variant: ProductVariant,
  ) => void;
  readonly onConnectOffer: (
    product: ProductSummary,
    variant: ProductVariant,
  ) => void;
}

export function ProductExpandedRow({
  product,
  onEditVariant,
  onDeleteVariant,
  onAdjustStock,
  onConnectOffer,
}: ProductExpandedRowProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");
  const tBundles = useTranslations("bundles");
  const locale = useLocale();
  const { purchaseCost: purchaseCostEnabled } = useFeatureFlags();

  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<VariantDetailTab>("offers");

  const detailQuery = useProductDetail(product.id);
  const variants = useMemo(
    () =>
      (detailQuery.data?.product.variants ?? product.variants).filter(
        (v) => v.kind !== ProductVariantKind.BUNDLE,
      ),
    [detailQuery.data?.product.variants, product.variants],
  );
  const listingsByVariant = useMemo(() => {
    const map = new Map<string, ProductListing[]>();
    for (const listing of detailQuery.data?.listings ?? []) {
      const existing = map.get(listing.variantId);
      if (existing) {
        existing.push(listing);
      } else {
        map.set(listing.variantId, [listing]);
      }
    }
    return map;
  }, [detailQuery.data?.listings]);

  const toggleVariantExpand = (variantId: string) => {
    setExpandedVariantId((prev) => (prev === variantId ? null : variantId));
  };

  const isLastVariant = variants.length <= 1;

  const columns = useMemo(
    () => [
      createExpandColumn<ProductVariant>({
        headerLabel: tExpanded("expandVariantColumn"),
        isRowExpanded: (variant) => expandedVariantId === variant.id,
        onToggleExpand: (variant) => toggleVariantExpand(variant.id),
        getControlsId: (variant) => `variant-details-${variant.id}`,
        getAriaLabel: (variant, expanded) =>
          expanded
            ? tExpanded("collapseVariantAria", { sku: variant.sku })
            : tExpanded("expandVariantAria", { sku: variant.sku }),
      }),
      columnHelper.accessor("name", {
        header: tExpanded("columns.variant"),
        cell: ({ row }) => {
          const variant = row.original;
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <EntityThumbnail
                src={variant.imageUrl ?? product.imageUrl}
                alt={variant.name}
                size="sm"
              />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-foreground">
                  {variant.name}
                </div>
                <div
                  translate="no"
                  className="truncate font-mono text-[11px] text-muted-foreground"
                >
                  SKU: {variant.sku}
                  {variant.ean ? ` · EAN: ${variant.ean}` : ""}
                </div>
                {(variant.usedInBundlesCount ?? 0) > 0 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setExpandedVariantId(variant.id);
                      setActiveTab("sets");
                    }}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-800 transition-colors hover:bg-violet-500/20 dark:text-violet-200"
                  >
                    <Layers aria-hidden="true" className="size-2.5" />
                    <span>
                      {tBundles("usedInSetsLink", {
                        count: variant.usedInBundlesCount ?? 0,
                      })}
                    </span>
                  </button>
                ) : null}
                {variant.nearestExpiresAt ? (
                  <div className="mt-1">
                    <ExpiryBadge
                      expiresAt={variant.nearestExpiresAt}
                      quantity={
                        variant.nearExpiryQuantity &&
                        variant.nearExpiryQuantity > 0
                          ? variant.nearExpiryQuantity
                          : undefined
                      }
                    />
                  </div>
                ) : null}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("priceGross", {
        header: () => (
          <span className="block text-right">{tExpanded("columns.price")}</span>
        ),
        cell: ({ row }) => {
          const variant = row.original;
          const margin =
            purchaseCostEnabled && variant.purchasePriceGross !== null
              ? computeVariantMargin(
                  variant.priceGross,
                  variant.purchasePriceGross,
                )
              : null;

          return (
            <div className="text-right whitespace-nowrap tabular-nums">
              <div className="text-xs font-medium">
                {formatMoney(variant.priceGross, variant.currency, locale)}
              </div>
              {margin && variant.purchasePriceGross !== null ? (
                <div className="text-[11px] text-muted-foreground">
                  {tExpanded("costMarginSubline", {
                    cost: formatMoney(
                      variant.purchasePriceGross,
                      variant.currency,
                      locale,
                    ),
                    margin:
                      margin.marginPercent !== null
                        ? `${margin.marginPercent.toFixed(1)}%`
                        : "—",
                  })}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "stock",
        header: () => (
          <span className="block text-right">{tExpanded("columns.stock")}</span>
        ),
        cell: ({ row }) => {
          const variant = row.original;
          return (
            <div className="text-right text-xs whitespace-nowrap tabular-nums">
              <span className="font-medium text-foreground">
                {variant.totalOnHand}
              </span>
              <span className="text-muted-foreground"> / </span>
              <span className="text-muted-foreground">
                {variant.totalReserved}
              </span>
              <span className="text-muted-foreground"> / </span>
              <span
                className={cn(
                  "font-semibold",
                  variant.totalSellable <= 0
                    ? "text-destructive"
                    : "text-foreground",
                )}
              >
                {variant.totalSellable}
              </span>
            </div>
          );
        },
      }),
      columnHelper.accessor("listingsCount", {
        header: () => (
          <span className="block text-right">
            {tExpanded("columns.offers")}
          </span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right text-xs font-medium tabular-nums">
            {getValue()}
          </div>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{tExpanded("columns.actions")}</span>
        ),
        cell: ({ row }) => (
          <VariantRowActions
            variant={row.original}
            isLastVariant={isLastVariant}
            onAdjustStock={(v) => onAdjustStock(product, v)}
            onConnectOffer={(v) => onConnectOffer(product, v)}
            onEditVariant={(v) => onEditVariant(product, v)}
            onDeleteVariant={(v) => onDeleteVariant(product, v)}
          />
        ),
      }),
    ],
    [
      expandedVariantId,
      isLastVariant,
      locale,
      onAdjustStock,
      onConnectOffer,
      onDeleteVariant,
      onEditVariant,
      product,
      purchaseCostEnabled,
      tBundles,
      tExpanded,
    ],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: variants,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3 px-4 py-3.5 text-sm">
      <div className="text-xs font-semibold text-muted-foreground">
        {t("variants")} ({variants.length})
      </div>

      <DataTable
        table={table}
        caption={tExpanded("tableCaption", { name: product.name })}
        captionId={`product-variants-caption-${product.id}`}
        getRowId={(variant) => variant.id}
        expandedRowId={expandedVariantId}
        getExpandedPanelId={(variantId) => `variant-details-${variantId}`}
        onRowClick={(variant) => toggleVariantExpand(variant.id)}
        renderExpandedRow={(variant) => {
          const variantListings = listingsByVariant.get(variant.id) ?? [];

          return (
            <div className="space-y-3 px-4 py-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                <div
                  role="tablist"
                  aria-label={tExpanded("variantDetailTabsAria")}
                  className="flex flex-wrap items-center gap-1"
                >
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "offers" ? "secondary" : "ghost"}
                    aria-selected={activeTab === "offers"}
                    onClick={() => setActiveTab("offers")}
                  >
                    {tExpanded("tabs.offers", {
                      count: variantListings.length,
                    })}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "stock" ? "secondary" : "ghost"}
                    aria-selected={activeTab === "stock"}
                    onClick={() => setActiveTab("stock")}
                  >
                    {tExpanded("tabs.stock")}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "sets" ? "secondary" : "ghost"}
                    aria-selected={activeTab === "sets"}
                    onClick={() => setActiveTab("sets")}
                  >
                    {tExpanded("tabs.sets", {
                      count:
                        variant.usedInBundles?.length ??
                        variant.usedInBundlesCount ??
                        0,
                    })}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "parameters" ? "secondary" : "ghost"}
                    aria-selected={activeTab === "parameters"}
                    onClick={() => setActiveTab("parameters")}
                  >
                    {tExpanded("tabs.parameters")}
                  </Button>
                </div>

                <Link
                  href={`/products/${encodeURIComponent(product.id)}?variantId=${encodeURIComponent(variant.id)}`}
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  <span>{tExpanded("openVariantWorkspace")}</span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </Link>
              </div>

              {activeTab === "offers" ? (
                <div role="tabpanel" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {tExpanded("offersDrawerTitle", { sku: variant.sku })}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onConnectOffer(product, variant)}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      <span>{tExpanded("connectOffer")}</span>
                    </Button>
                  </div>
                  <VariantOffersList
                    productId={product.id}
                    variant={variant}
                    listings={variantListings}
                    isLoading={detailQuery.isLoading}
                  />
                </div>
              ) : activeTab === "stock" ? (
                <div role="tabpanel" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {t("stockHeading")} —{" "}
                      <span translate="no" className="font-mono">
                        {variant.sku}
                      </span>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onAdjustStock(product, variant)}
                    >
                      <span>{t("adjustStock")}</span>
                    </Button>
                  </div>
                  <VariantStockCounters variant={variant} />
                  <div className="border-t pt-3">
                    <VariantLotsList variantId={variant.id} />
                  </div>
                  <div className="border-t pt-3">
                    <VariantMovementsSection
                      variantId={variant.id}
                      limit={10}
                    />
                  </div>
                </div>
              ) : activeTab === "sets" ? (
                <div role="tabpanel">
                  <VariantSetsList
                    variant={variant}
                    isLoading={
                      detailQuery.isLoading &&
                      variant.usedInBundles === undefined
                    }
                  />
                </div>
              ) : (
                <div role="tabpanel" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {tExpanded("tabs.parameters")}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onEditVariant(product, variant)}
                    >
                      <span>{t("editVariantHeading")}</span>
                    </Button>
                  </div>
                  <VariantParametersList attributes={variant.attributes} />
                </div>
              )}
            </div>
          );
        }}
      />
    </div>
  );
}
