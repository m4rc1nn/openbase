"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import {
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { Archive, ArchiveRestore, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createSelectionColumn,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { SetThumbnail } from "@/components/openbase/set-thumbnail";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { prefetchProductDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { analyzeBundleAvailability } from "./bundle-stock-badge";
import { SetMobileCards } from "./set-mobile-cards";

interface SetVariantRow {
  readonly id: string;
  readonly product: ProductSummary;
  readonly variant: ProductVariant;
}

const columnHelper = createColumnHelper<SetVariantRow>();
const MAX_VISIBLE_COMPONENTS = 3;

function buildSetHref(
  product: ProductSummary,
  variant: ProductVariant,
): string {
  const base = `/sets/${encodeURIComponent(product.id)}`;
  if (product.variants.length > 1) {
    return `${base}?variantId=${encodeURIComponent(variant.id)}`;
  }
  return base;
}

export interface SetsTableProps {
  readonly sets: readonly ProductSummary[];
  readonly totalCount?: number;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly rowSelection?: RowSelectionState;
  readonly onRowSelectionChange?: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onToggleArchive: (setProduct: ProductSummary) => void;
  readonly onDelete: (setProduct: ProductSummary) => void;
}

export function SetsTable({
  sets,
  totalCount,
  pageSize,
  onPageSizeChange,
  rowSelection = {},
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onToggleArchive,
  onDelete,
}: SetsTableProps) {
  const t = useTranslations("bundles");
  const tProducts = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const router = useRouter();
  const queryClient = useQueryClient();

  const data = useMemo<SetVariantRow[]>(() => {
    const rows: SetVariantRow[] = [];
    for (const product of sets) {
      for (const variant of product.variants) {
        if (variant.kind === ProductVariantKind.BUNDLE) {
          rows.push({ id: variant.id, product, variant });
        }
      }
    }
    return rows;
  }, [sets]);

  const columns = useMemo(
    () => [
      createSelectionColumn<SetVariantRow>({
        selectAllAriaLabel: tTable("selectAllVisible"),
        getRowAriaLabel: (row) =>
          tTable("selectRow", { label: row.product.name }),
      }),
      columnHelper.accessor((row) => row.product.name, {
        id: "name",
        header: t("columns.set"),
        cell: ({ row }) => {
          const { product, variant } = row.original;
          const channels = product.linkedIntegrations ?? [];
          const hasDistinctVariantName =
            variant.name && variant.name !== product.name;

          return (
            <div className="flex min-w-0 max-w-sm items-center gap-3">
              <SetThumbnail
                images={(variant.bundleComponents ?? []).map((c) => c.imageUrl)}
                fallbackSrc={variant.imageUrl ?? product.imageUrl}
                alt={product.name}
                size="sm"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="truncate text-sm font-medium text-foreground">
                  {product.name}
                  {hasDistinctVariantName ? (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      · {variant.name}
                    </span>
                  ) : null}
                </div>
                <div
                  translate="no"
                  className="truncate font-mono text-xs text-muted-foreground"
                >
                  {variant.sku}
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
        id: "contents",
        header: t("columns.contents"),
        cell: ({ row }) => {
          const components = row.original.variant.bundleComponents ?? [];
          if (components.length === 0) {
            return (
              <span className="text-xs text-muted-foreground">
                {t("emptyHint")}
              </span>
            );
          }

          const visible = components.slice(0, MAX_VISIBLE_COMPONENTS);
          const overflowCount = components.length - visible.length;

          return (
            <div className="flex max-w-md flex-wrap items-center gap-1.5">
              {visible.map((component) => {
                const isShort = component.sellableStock < component.quantity;
                return (
                  <Badge
                    key={component.componentVariantId}
                    variant="outline"
                    title={`${component.quantity}x ${component.productName} (${component.sku})`}
                    className={cn(
                      "max-w-[220px] truncate px-2 py-0.5 text-xs font-normal",
                      isShort &&
                        "border-destructive/50 bg-destructive/10 text-destructive",
                    )}
                  >
                    <span className="font-semibold tabular-nums">
                      {component.quantity}x
                    </span>{" "}
                    <span className="truncate">{component.productName}</span>
                  </Badge>
                );
              })}
              {overflowCount > 0 ? (
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0.5 text-[11px]"
                >
                  {t("moreComponents", { count: overflowCount })}
                </Badge>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "available",
        header: () => (
          <span className="block text-right">{t("columns.available")}</span>
        ),
        cell: ({ row }) => {
          const { variant } = row.original;
          const available = variant.totalSellable;
          const bottleneck = variant.bundleBottleneck;
          let availabilityTooltip: string | undefined;
          if (bottleneck && bottleneck.availableSets === 0) {
            availabilityTooltip = t("outOfStockHint", {
              name: bottleneck.productName,
              stock: bottleneck.sellableStock,
            });
          } else if (
            bottleneck &&
            variant.bundleComponents &&
            analyzeBundleAvailability(variant.bundleComponents)
              .hasStrictBottleneck
          ) {
            availabilityTooltip = t("limitedBy", {
              name: bottleneck.productName,
              stock: bottleneck.sellableStock,
            });
          }

          return (
            <div className="text-right font-medium tabular-nums">
              {available <= 0 ? (
                <Badge
                  variant="destructive"
                  className="tabular-nums"
                  title={availabilityTooltip}
                >
                  {available}
                </Badge>
              ) : (
                <span
                  className="text-sm font-semibold"
                  title={availabilityTooltip}
                >
                  {available}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "offers",
        header: () => (
          <span className="block text-right">{t("columns.offers")}</span>
        ),
        cell: ({ row }) => {
          const listingsCount = row.original.variant.listingsCount;
          return (
            <div className="text-right text-xs tabular-nums">
              {listingsCount > 0 ? (
                <span className="font-medium text-foreground">
                  {listingsCount}
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor((row) => row.product.status, {
        id: "status",
        header: t("columns.status"),
        cell: ({ getValue }) => {
          const status = getValue();
          return (
            <StatusBadge
              label={tProducts(`status.${status}`)}
              tone={mapProductStatusTone(status)}
            />
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        cell: ({ row }) => {
          const { product, variant } = row.original;
          const isArchived = product.status === ProductStatus.ARCHIVED;
          const totalListings = product.variants.reduce(
            (sum, v) => sum + v.listingsCount,
            0,
          );
          const editHref = buildSetHref(product, variant);

          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", { label: product.name })}
              primaryAction={{
                id: "edit",
                label: t("editSet"),
                ariaLabel: t("editSetAria", { name: product.name }),
                icon: <Pencil aria-hidden="true" className="size-4" />,
                href: editHref,
                onPrefetch: () =>
                  prefetchProductDetail(queryClient, product.id),
              }}
              groups={[
                {
                  id: "lifecycle",
                  items: [
                    {
                      id: isArchived ? "restore" : "archive",
                      label: isArchived ? t("restoreSet") : t("archiveSet"),
                      icon: isArchived ? (
                        <ArchiveRestore aria-hidden="true" className="size-4" />
                      ) : (
                        <Archive aria-hidden="true" className="size-4" />
                      ),
                      onSelect: () => onToggleArchive(product),
                    },
                  ],
                },
                {
                  id: "destructive",
                  items: [
                    {
                      id: "delete",
                      label: t("deleteSet"),
                      icon: <Trash2 aria-hidden="true" className="size-4" />,
                      variant: "destructive",
                      disabled: totalListings > 0,
                      disabledReason:
                        totalListings > 0
                          ? t("deleteSetBlockedLinked")
                          : undefined,
                      onSelect: () => onDelete(product),
                    },
                  ],
                },
              ]}
            />
          );
        },
      }),
    ],
    [onDelete, onToggleArchive, queryClient, t, tProducts, tTable],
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
        <SetMobileCards
          sets={sets}
          rowSelection={rowSelection}
          onRowSelectionChange={onRowSelectionChange}
          onToggleArchive={onToggleArchive}
          onDelete={onDelete}
        />
      </div>

      <div className="hidden md:block">
        <DataTable
          table={table}
          caption={t("tableCaption")}
          captionId="sets-table-caption"
          getRowId={(row) => row.id}
          onRowClick={(row) =>
            router.push(buildSetHref(row.product, row.variant))
          }
        />
      </div>

      <DataTablePagination
        loadedCount={sets.length}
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
