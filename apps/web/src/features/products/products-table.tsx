"use client";

import { useMemo, type ReactNode } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import { ProductStatus, type ProductSummary } from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Link2,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createSelectionColumn,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/formatters";

const columnHelper = createColumnHelper<ProductSummary>();

export interface ProductsTableProps {
  readonly products: readonly ProductSummary[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onOpenProduct: (productId: string) => void;
  readonly onAdjustStock: (product: ProductSummary) => void;
  readonly onSyncChannels?: (product: ProductSummary) => void;
  readonly onDuplicateProduct: (product: ProductSummary) => void;
  readonly onToggleArchive: (product: ProductSummary) => void;
  readonly onRequestDelete: (product: ProductSummary) => void;
  readonly expandedRowIds?: ReadonlySet<string>;
  readonly renderExpandedRow?: (product: ProductSummary) => ReactNode;
}

export function ProductsTable({
  products,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onOpenProduct,
  onAdjustStock,
  onSyncChannels,
  onDuplicateProduct,
  onToggleArchive,
  onRequestDelete,
  expandedRowIds,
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
      columnHelper.accessor("name", {
        header: t("columns.product"),
        cell: ({ row }) => {
          const product = row.original;
          const primary = product.variants[0];
          const extraVariants = Math.max(0, product.variants.length - 1);
          const channels = product.linkedIntegrations ?? [];

          return (
            <div className="flex min-w-0 max-w-md items-center gap-3">
              <EntityThumbnail
                src={product.imageUrl ?? primary?.imageUrl}
                alt={product.name}
                size="sm"
              />
              <div className="min-w-0 space-y-0.5">
                <button
                  type="button"
                  onClick={() => onOpenProduct(product.id)}
                  className="block max-w-full truncate text-left text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {product.name}
                </button>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  {primary ? (
                    <span translate="no" className="font-mono">
                      SKU: {primary.sku}
                    </span>
                  ) : null}
                  {primary?.ean ? (
                    <span translate="no" className="font-mono">
                      EAN: {primary.ean}
                    </span>
                  ) : null}
                  {extraVariants > 0 ? (
                    <Badge
                      variant="outline"
                      className="px-1.5 py-0 text-[11px]"
                    >
                      {t("table.moreVariants", { count: extraVariants })}
                    </Badge>
                  ) : null}
                  {product.category ? <span>· {product.category}</span> : null}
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
          const primary = row.original.variants[0];
          return (
            <div className="text-right font-medium tabular-nums">
              {primary
                ? formatMoney(primary.priceGross, primary.currency, locale)
                : "—"}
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
          const totalOnHand = row.original.variants.reduce(
            (sum, v) => sum + v.totalOnHand,
            0,
          );
          return <div className="text-right tabular-nums">{totalOnHand}</div>;
        },
      }),
      columnHelper.display({
        id: "reserved",
        header: () => (
          <span className="block text-right">{t("columns.reserved")}</span>
        ),
        cell: ({ row }) => {
          const totalReserved = row.original.variants.reduce(
            (sum, v) => sum + v.totalReserved,
            0,
          );
          return (
            <div className="text-right text-muted-foreground tabular-nums">
              {totalReserved}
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
          const totalSellable = row.original.variants.reduce(
            (sum, v) => sum + v.totalSellable,
            0,
          );
          return (
            <div className="text-right font-medium tabular-nums">
              {totalSellable <= 0 ? (
                <Badge variant="destructive" className="tabular-nums">
                  {totalSellable}
                </Badge>
              ) : (
                totalSellable
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "listings",
        header: () => (
          <span className="block text-right">{t("columns.listings")}</span>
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
        header: () => <span className="sr-only">{tTable("operations")}</span>,
        cell: ({ row }) => {
          const product = row.original;
          const primary = product.variants[0];
          const isArchived = product.status === ProductStatus.ARCHIVED;

          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", { label: product.name })}
              primaryAction={{
                id: "inline-stock",
                label: t("actions.adjustStock"),
                icon: (
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                ),
                disabled: !primary,
                onSelect: () => onAdjustStock(product),
              }}
              secondaryAction={{
                id: "inline-edit",
                label: t("detail.editProduct"),
                icon: <Pencil aria-hidden="true" className="size-3.5" />,
                href: `/products/${encodeURIComponent(product.id)}`,
              }}
              groups={[
                {
                  id: "primary",
                  items: [
                    {
                      id: "link-offer",
                      label: t("actions.linkOffer"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      href: `/products/${encodeURIComponent(product.id)}#link-offer`,
                    },
                  ],
                },
                {
                  id: "cross-nav",
                  items: [
                    {
                      id: "view-offers",
                      label: t("actions.viewMarketplaceOffers"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      hidden: !primary,
                      href: primary
                        ? `/marketplace-offers?search=${encodeURIComponent(primary.sku)}`
                        : undefined,
                    },
                  ],
                },
                {
                  id: "lifecycle",
                  items: [
                    ...(product.variants.some((v) => v.listingsCount > 0) &&
                    onSyncChannels
                      ? [
                          {
                            id: "sync-channels",
                            label: t("actions.syncChannels"),
                            icon: (
                              <RefreshCw
                                aria-hidden="true"
                                className="size-4"
                              />
                            ),
                            onSelect: () => onSyncChannels(product),
                          },
                        ]
                      : []),
                    {
                      id: "duplicate",
                      label: t("actions.duplicate"),
                      icon: <Copy aria-hidden="true" className="size-4" />,
                      onSelect: () => onDuplicateProduct(product),
                    },
                    {
                      id: "toggle-archive",
                      label: isArchived
                        ? t("actions.restore")
                        : t("actions.archive"),
                      icon: isArchived ? (
                        <ArchiveRestore aria-hidden="true" className="size-4" />
                      ) : (
                        <Archive aria-hidden="true" className="size-4" />
                      ),
                      onSelect: () => onToggleArchive(product),
                    },
                    {
                      id: "delete",
                      label: t("actions.delete"),
                      icon: <Trash2 aria-hidden="true" className="size-4" />,
                      variant: "destructive",
                      onSelect: () => onRequestDelete(product),
                    },
                  ],
                },
              ]}
            />
          );
        },
      }),
    ],
    [
      locale,
      onAdjustStock,
      onDuplicateProduct,
      onOpenProduct,
      onRequestDelete,
      onSyncChannels,
      onToggleArchive,
      t,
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
        table={table}
        caption={t("table.caption")}
        captionId="products-table-caption"
        expandedRowIds={expandedRowIds}
        getRowId={(row) => row.id}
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
