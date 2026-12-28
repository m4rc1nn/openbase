"use client";

import { useMemo, type ReactNode } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { ProductSummary } from "@openbase/contracts";
import { Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  createExpandColumn,
  createSelectionColumn,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { summarizeProductExpiry } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { summarizeProductStock } from "./price-summary";
import { ProductMobileCards } from "./product-mobile-cards";
import {
  ProductRowActions,
  type ProductRowActionCallbacks,
} from "./product-row-actions";

const columnHelper = createColumnHelper<ProductSummary>();

export interface ProductsTableProps extends ProductRowActionCallbacks {
  readonly products: readonly ProductSummary[];
  readonly totalCount?: number;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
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
  pageSize,
  onPageSizeChange,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  expandedProductId,
  onToggleExpand,
  renderExpandedRow,
  onAddVariant,
  onDuplicateProduct,
  onToggleArchiveProduct,
  onDeleteProduct,
}: ProductsTableProps) {
  const t = useTranslations("products");
  const tBundles = useTranslations("bundles");
  const tTable = useTranslations("dataTable");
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
          const distinctBundleIds = new Set<string>();
          let fallbackMaxBundles = 0;
          for (const variant of product.variants) {
            if (variant.usedInBundles && variant.usedInBundles.length > 0) {
              for (const bundle of variant.usedInBundles) {
                distinctBundleIds.add(bundle.productId);
              }
            } else if (variant.usedInBundlesCount > fallbackMaxBundles) {
              fallbackMaxBundles = variant.usedInBundlesCount;
            }
          }
          const setsCount =
            distinctBundleIds.size > 0
              ? distinctBundleIds.size
              : fallbackMaxBundles;

          return (
            <div className="flex min-w-0 max-w-[230px] items-center gap-2.5 xl:max-w-[280px] 2xl:max-w-md">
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
          const plannedTotal = row.original.variants.reduce(
            (sum, v) => sum + v.plannedIncomingQuantity,
            0,
          );
          return (
            <div className="space-y-0.5 text-right font-medium tabular-nums">
              <div>
                {stock.sellable <= 0 ? (
                  <Badge variant="destructive" className="tabular-nums">
                    {stock.sellable}
                  </Badge>
                ) : (
                  stock.sellable
                )}
              </div>
              {plannedTotal > 0 ? (
                <div>
                  <Badge
                    variant="outline"
                    className="border-blue-500/35 bg-blue-500/10 px-1.5 py-0 text-[10px] font-medium text-blue-700 tabular-nums dark:text-blue-300"
                  >
                    {t("variantsTable.plannedIncoming", {
                      count: plannedTotal,
                    })}
                  </Badge>
                </div>
              ) : null}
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
            <ProductRowActions
              product={product}
              onAddVariant={onAddVariant}
              onDuplicateProduct={onDuplicateProduct}
              onToggleArchiveProduct={onToggleArchiveProduct}
              onDeleteProduct={onDeleteProduct}
            />
          );
        },
      }),
    ],
    [
      expandedProductId,
      onAddVariant,
      onDeleteProduct,
      onDuplicateProduct,
      onToggleArchiveProduct,
      onToggleExpand,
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
      <div className="md:hidden">
        <ProductMobileCards
          products={products}
          rowSelection={rowSelection}
          onRowSelectionChange={onRowSelectionChange}
          expandedProductId={expandedProductId}
          onToggleExpand={onToggleExpand}
          renderExpandedRow={renderExpandedRow}
          onAddVariant={onAddVariant}
          onDuplicateProduct={onDuplicateProduct}
          onToggleArchiveProduct={onToggleArchiveProduct}
          onDeleteProduct={onDeleteProduct}
        />
      </div>

      <div className="hidden md:block">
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
      </div>

      <DataTablePagination
        loadedCount={products.length}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
