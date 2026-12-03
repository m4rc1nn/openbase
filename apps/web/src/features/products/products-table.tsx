"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { ProductSummary } from "@openbase/contracts";
import { Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  createExpandColumn,
  createSelectionColumn,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { summarizeProductExpiry } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { summarizeProductPrices, summarizeProductStock } from "./price-summary";

const columnHelper = createColumnHelper<ProductSummary>();

export interface ProductsTableProps {
  readonly products: readonly ProductSummary[];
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
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  expandedProductId,
  onToggleExpand,
  renderExpandedRow,
}: ProductsTableProps) {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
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
          const variantCount = product.variants.length;
          const channels = product.linkedIntegrations ?? [];
          const expirySummary = summarizeProductExpiry(product.variants);

          return (
            <div className="flex min-w-0 max-w-md items-center gap-3">
              <EntityThumbnail
                src={product.imageUrl ?? primary?.imageUrl}
                alt={product.name}
                size="sm"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="truncate text-sm font-medium text-foreground">
                  {product.name}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <Badge
                    variant="outline"
                    className="px-1.5 py-0 text-[11px] tabular-nums"
                  >
                    {t("table.variantCount", { count: variantCount })}
                  </Badge>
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
        id: "price",
        header: () => (
          <span className="block text-right">{t("columns.price")}</span>
        ),
        cell: ({ row }) => {
          const summaries = summarizeProductPrices(
            row.original.variants,
            locale,
          );
          if (summaries.length === 0) {
            return (
              <div className="text-right text-muted-foreground tabular-nums">
                —
              </div>
            );
          }

          return (
            <div className="space-y-0.5 text-right font-medium tabular-nums">
              {summaries.map((item) => (
                <div key={item.currency} className="whitespace-nowrap">
                  {item.formatted}
                </div>
              ))}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "onHand",
        header: () => (
          <span className="block text-right">{t("columns.onHand")}</span>
        ),
        cell: ({ row }) => {
          const stock = summarizeProductStock(row.original.variants);
          return <div className="text-right tabular-nums">{stock.onHand}</div>;
        },
      }),
      columnHelper.display({
        id: "reserved",
        header: () => (
          <span className="block text-right">{t("columns.reserved")}</span>
        ),
        cell: ({ row }) => {
          const stock = summarizeProductStock(row.original.variants);
          return (
            <div className="text-right text-muted-foreground tabular-nums">
              {stock.reserved}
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
          const label = t("table.openDetails", { name: product.name });
          return (
            <div className="flex justify-end">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Link
                      href={`/products/${encodeURIComponent(product.id)}`}
                      aria-label={label}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                      )}
                    >
                      <Pencil aria-hidden="true" className="size-3.5" />
                      <span>{t("detail.editProduct")}</span>
                    </Link>
                  }
                />
                <TooltipContent>{t("table.detailsTooltip")}</TooltipContent>
              </Tooltip>
            </div>
          );
        },
      }),
    ],
    [expandedProductId, locale, onToggleExpand, t, tTable],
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
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}
