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
import { Layers, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTable, createExpandColumn } from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useProductDetail } from "./use-products-queries";
import { ExpiryBadge } from "./expiry-badge";
import { StorageVariantExpandedRow } from "./storage-variant-expanded-row";
import { VariantRowActions } from "./variant-row-actions";

const columnHelper = createColumnHelper<ProductVariant>();

export interface ProductExpandedRowProps {
  readonly product: ProductSummary;
  readonly onAddVariant?: (product: ProductSummary) => void;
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
  readonly onDuplicateVariant?: (
    product: ProductSummary,
    variant: ProductVariant,
    existingSkus: readonly string[],
  ) => void;
}

export function ProductExpandedRow({
  product,
  onAddVariant,
  onDeleteVariant,
  onAdjustStock,
  onConnectOffer,
  onDuplicateVariant,
}: ProductExpandedRowProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");
  const tBundles = useTranslations("bundles");
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(
    null,
  );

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
                  <Link
                    href={`/products/${encodeURIComponent(product.id)}?variantId=${encodeURIComponent(variant.id)}&tab=sets`}
                    onClick={(event) => event.stopPropagation()}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-800 transition-colors hover:bg-violet-500/20 dark:text-violet-200"
                  >
                    <Layers aria-hidden="true" className="size-2.5" />
                    <span>
                      {tBundles("usedInSetsLink", {
                        count: variant.usedInBundlesCount ?? 0,
                      })}
                    </span>
                  </Link>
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
            onAdjustStock={(v) => onAdjustStock(product, v)}
            onConnectOffer={(v) => onConnectOffer(product, v)}
            productId={product.id}
            onDuplicateVariant={
              onDuplicateVariant
                ? (v) =>
                    onDuplicateVariant(
                      product,
                      v,
                      variants.map((item) => item.sku),
                    )
                : undefined
            }
            onDeleteVariant={(v) => onDeleteVariant(product, v)}
          />
        ),
      }),
    ],
    [
      expandedVariantId,
      onAdjustStock,
      onConnectOffer,
      onDeleteVariant,
      onDuplicateVariant,
      product,
      tBundles,
      tExpanded,
      variants,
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
    <div className="space-y-3 p-4 text-sm md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-muted-foreground">
          {t("variants")} ({variants.length})
        </div>
        {onAddVariant ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onAddVariant(product)}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{tExpanded("addVariant")}</span>
          </Button>
        ) : null}
      </div>

      {variants.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 p-4 text-center text-xs text-muted-foreground">
          {tExpanded("emptyVariants")}
        </div>
      ) : (
        <DataTable
          table={table}
          caption={tExpanded("tableCaption", { name: product.name })}
          captionId={`product-variants-caption-${product.id}`}
          expandedRowId={expandedVariantId}
          getRowId={(variant) => variant.id}
          getExpandedPanelId={(variantId) => `variant-details-${variantId}`}
          onRowClick={(variant) => toggleVariantExpand(variant.id)}
          renderExpandedRow={(variant) => (
            <StorageVariantExpandedRow
              productId={product.id}
              productName={product.name}
              variant={variant}
              listings={listingsByVariant.get(variant.id) ?? []}
              isLoading={detailQuery.isLoading}
              onAdjustStock={() => onAdjustStock(product, variant)}
              onConnectOffer={() => onConnectOffer(product, variant)}
            />
          )}
        />
      )}
    </div>
  );
}
