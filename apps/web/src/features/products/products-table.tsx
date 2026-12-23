"use client";

import { useMemo, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { ProductSummary } from "@openbase/contracts";
import { Layers, Pencil } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createExpandColumn,
  createSelectionColumn,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { prefetchProductDetail } from "@/lib/prefetch";
import { summarizeProductExpiry } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { summarizeProductStock, summarizeProductPrices } from "./price-summary";

const columnHelper = createColumnHelper<ProductSummary>();

export interface ProductsTableProps {
  readonly products: readonly ProductSummary[];
  readonly totalCount?: number;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly expandedProductId: string | null;
  readonly onToggleExpand: (productId: string) => void;
  readonly renderExpandedRow?: (product: ProductSummary) => ReactNode;
}

export function ProductsTable({
  products,
  totalCount,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  expandedProductId,
  onToggleExpand,
  renderExpandedRow,
}: ProductsTableProps) {
  const locale = useLocale();
  const t = useTranslations("products");
  const tBundles = useTranslations("bundles");
  const tTable = useTranslations("dataTable");
  const queryClient = useQueryClient();
  const data = useMemo(() => [...products], [products]);

  const columns = useMemo(
    () => [
      createSelectionColumn<ProductSummary>({
        selectAllAriaLabel: tTable("selectAllVisible"),
        getRowAriaLabel: (product) =>
          tTable("selectRow", { label: product.name }),
      }),
      createExpandColumn<ProductSummary>({
        headerLabel: t("table.expandColumn"),
        isRowExpanded: (product) => expandedProductId === product.id,
        onToggleExpand: (product) => onToggleExpand(product.id),
        getControlsId: (product) => `product-variants-${product.id}`,
        getAriaLabel: (product, expanded) =>
          expanded
            ? t("table.collapseVariants", { name: product.name })
            : t("table.expandVariants", { name: product.name }),
      }),
      columnHelper.accessor("name", {
        header: t("columns.product"),
        cell: ({ row }) => {
          const product = row.original;
          const primary = product.variants[0];
          const channels = product.linkedIntegrations ?? [];
          const expirySummary = summarizeProductExpiry(product.variants);
          const distinctBundleIds = new Set<string>();
          let fallbackMaxBundles = 0;
          for (const variant of product.variants) {
            if (variant.usedInBundles && variant.usedInBundles.length > 0) {
              for (const bundle of variant.usedInBundles) {
                distinctBundleIds.add(bundle.productId);
              }
            } else if ((variant.usedInBundlesCount ?? 0) > fallbackMaxBundles) {
              fallbackMaxBundles = variant.usedInBundlesCount ?? 0;
            }
          }
          const setsCount =
            distinctBundleIds.size > 0
              ? distinctBundleIds.size
              : fallbackMaxBundles;

          return (
            <div className="flex min-w-0 max-w-60 items-center gap-3 2xl:max-w-md">
              <EntityThumbnail
                src={product.imageUrl ?? primary?.imageUrl}
                alt={product.name}
                size="sm"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="line-clamp-2 whitespace-normal text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                  {product.name}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  {setsCount > 0 ? (
                    <Badge
                      variant="secondary"
                      className="gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[11px] font-medium text-violet-800 dark:text-violet-200"
                    >
                      <Layers aria-hidden="true" className="size-3 shrink-0" />
                      <span>
                        {tBundles("usedInSetsLink", { count: setsCount })}
                      </span>
                    </Badge>
                  ) : null}
                  {product.category ? (
                    <span className="truncate">{product.category}</span>
                  ) : null}
                  {expirySummary.nearExpiryQuantity > 0 &&
                  expirySummary.nearestExpiresAt ? (
                    <ExpiryBadge
                      expiresAt={expirySummary.nearestExpiresAt}
                      quantity={expirySummary.nearExpiryQuantity}
                      onlyWhenUrgent
                    />
                  ) : null}
                </div>
                {channels.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {channels.map((ch) => (
                      <Badge
                        key={ch.integrationId}
                        variant="secondary"
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {ch.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "sku",
        header: t("columns.sku"),
        cell: ({ row }) => {
          const variants = row.original.variants;
          return variants.length === 1 ? (
            <span
              translate="no"
              className="block max-w-32 whitespace-normal break-all font-mono text-xs"
            >
              {variants[0]?.sku}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {t("table.variantCount", { count: variants.length })}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: "price",
        header: () => (
          <span className="block text-right">{t("columns.price")}</span>
        ),
        cell: ({ row }) => {
          const ranges = summarizeProductPrices(row.original.variants, locale);
          return (
            <div className="text-right font-medium tabular-nums">
              {ranges.length
                ? ranges.map((item) => (
                    <p key={item.currency}>{item.formatted}</p>
                  ))
                : "—"}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "sellable",
        header: () => (
          <span className="block text-right">{t("columns.sellable")}</span>
        ),
        cell: ({ row }) => {
          const stock = summarizeProductStock(row.original.variants);
          return (
            <div className="text-right font-medium tabular-nums">
              {stock.sellable <= 0 ? (
                <Badge variant="destructive" className="tabular-nums">
                  {stock.sellable}
                </Badge>
              ) : (
                stock.sellable
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "listings",
        header: () => (
          <span className="block text-right">{t("columns.offers")}</span>
        ),
        cell: ({ row }) => {
          const totalListings = row.original.variants.reduce(
            (sum, v) => sum + v.listingsCount,
            0,
          );
          return <div className="text-right tabular-nums">{totalListings}</div>;
        },
      }),
      columnHelper.accessor("status", {
        header: t("columns.status"),
        cell: ({ getValue }) => {
          const status = getValue();
          return (
            <StatusBadge
              label={t(`status.${status}`)}
              tone={mapProductStatusTone(status)}
            />
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.detailsColumn")}</span>
        ),
        cell: ({ row }) => {
          const product = row.original;
          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", { label: product.name })}
              groups={[]}
              primaryAction={{
                id: "edit",
                label: t("table.detailsTooltip"),
                ariaLabel: t("table.openDetails", { name: product.name }),
                icon: <Pencil aria-hidden="true" className="size-4" />,
                href: `/products/${encodeURIComponent(product.id)}`,
                onPrefetch: () =>
                  prefetchProductDetail(queryClient, product.id),
              }}
            />
          );
        },
      }),
    ],
    [
      locale,
      expandedProductId,
      onToggleExpand,
      queryClient,
      t,
      tBundles,
      tTable,
    ],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: {
      rowSelection,
    },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3">
      <DataTable
        className="max-2xl:[&_tr>td]:px-2 max-2xl:[&_tr>th]:px-2 max-2xl:[&_tr>th]:whitespace-normal"
        table={table}
        caption={t("table.caption")}
        captionId="products-table-caption"
        expandedRowId={expandedProductId}
        getRowId={(row) => row.id}
        getExpandedPanelId={(rowId) => `product-variants-${rowId}`}
        onRowClick={(product) => onToggleExpand(product.id)}
        renderExpandedRow={renderExpandedRow}
      />

      <DataTablePagination
        loadedCount={products.length}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
