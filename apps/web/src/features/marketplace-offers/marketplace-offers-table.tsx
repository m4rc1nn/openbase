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
import {
  OfferSyncStatus,
  ProductVariantKind,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import {
  ExternalLink,
  Link2,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import {
  DataTable,
  DataTablePagination,
  DataTableRowActions,
  createExpandColumn,
  createSelectionColumn,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  mapOfferLinkStatusTone,
  mapOfferSyncStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import {
  computeVariantMargin,
  getMarginToneClass,
} from "@/features/products/margin";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { formatMoney, formatPercent } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { OFFER_PUBLICATION_STATUSES } from "./filters";
import { OfferMobileCards } from "./offer-mobile-cards";

type KnownPublicationStatus = (typeof OFFER_PUBLICATION_STATUSES)[number];

function isKnownPublicationStatus(
  value: string,
): value is KnownPublicationStatus {
  return OFFER_PUBLICATION_STATUSES.some((status) => status === value);
}

const columnHelper = createColumnHelper<MarketplaceOfferSummary>();

export interface MarketplaceOffersTableProps {
  readonly offers: readonly MarketplaceOfferSummary[];
  readonly totalCount: number;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onOpenDetail: (offerId: string) => void;
  readonly onPairOffer: (offer: MarketplaceOfferSummary) => void;
  readonly onRequestUnpair: (offer: MarketplaceOfferSummary) => void;
  readonly onSyncListingStock: (offer: MarketplaceOfferSummary) => void;
  readonly onSetStockCap?: (offer: MarketplaceOfferSummary) => void;
  readonly onToggleSyncStock?: (offer: MarketplaceOfferSummary) => void;
  readonly isSyncingStock: boolean;
  readonly isTogglingSyncStock?: boolean;
  readonly expandedOfferId?: string | null;
  readonly renderExpandedRow?: (offer: MarketplaceOfferSummary) => ReactNode;
}

export function MarketplaceOffersTable({
  offers,
  totalCount,
  pageSize,
  onPageSizeChange,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onOpenDetail,
  onPairOffer,
  onRequestUnpair,
  onSyncListingStock,
  onSetStockCap,
  onToggleSyncStock,
  isSyncingStock,
  isTogglingSyncStock = false,
  expandedOfferId = null,
  renderExpandedRow,
}: MarketplaceOffersTableProps) {
  const t = useTranslations("marketplaceOffers");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const { user, features } = useAuth();
  const offerMaxStockEnabled = features.offerMaxStock;
  const canViewMargin =
    features.purchaseCost && Boolean(user?.scopes.includes("analytics:read"));
  const data = useMemo(() => [...offers], [offers]);

  const columns = useMemo(
    () => [
      createSelectionColumn<MarketplaceOfferSummary>({
        selectAllAriaLabel: tTable("selectAllVisible"),
        getRowAriaLabel: (offer) =>
          tTable("selectRow", { label: offer.externalOfferId }),
      }),
      createExpandColumn<MarketplaceOfferSummary>({
        headerLabel: t("table.expandColumn"),
        isRowExpanded: (offer) => expandedOfferId === offer.id,
        onToggleExpand: (offer) => onOpenDetail(offer.id),
        getControlsId: (offer) => `offer-expanded-${offer.id}`,
        getAriaLabel: (offer, expanded) =>
          expanded
            ? t("table.collapseOffer", { id: offer.externalOfferId })
            : t("table.expandOffer", { id: offer.externalOfferId }),
      }),
      columnHelper.accessor("name", {
        header: t("columns.offer"),
        cell: ({ row }) => {
          const offer = row.original;
          return (
            <div className="flex min-w-0 max-w-[195px] items-center gap-2 xl:max-w-[215px] 2xl:max-w-sm">
              <EntityThumbnail
                src={offer.imageUrl}
                alt={offer.name}
                size="sm"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="truncate text-sm font-medium text-foreground">
                  {offer.name}
                </div>
                <div className="flex min-w-0 items-center gap-x-2 truncate text-xs text-muted-foreground">
                  <span className="truncate font-medium">
                    {offer.integrationName}
                  </span>
                  <span translate="no" className="shrink-0 font-mono">
                    #{offer.externalOfferId}
                  </span>
                  {offer.externalSku ? (
                    <span translate="no" className="truncate font-mono">
                      SKU: {offer.externalSku}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => {
          const offer = row.original;
          const linked = offer.linkedVariant;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {linked ? (
                <StatusBadge
                  label={t(`syncStatus.${linked.syncStatus}`)}
                  tone={mapOfferSyncStatusTone(linked.syncStatus)}
                />
              ) : (
                <StatusBadge
                  label={t("filterUnlinked")}
                  tone={mapOfferLinkStatusTone("UNLINKED")}
                />
              )}
              {offer.publicationStatus !== "ACTIVE" ? (
                <Badge variant="outline" className="text-[11px]">
                  {isKnownPublicationStatus(offer.publicationStatus)
                    ? t(`publicationStatus.${offer.publicationStatus}`)
                    : offer.publicationStatus}
                </Badge>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "linkedVariant",
        header: t("columns.linkedVariant"),
        cell: ({ row }) => {
          const linked = row.original.linkedVariant;
          if (!linked) {
            return (
              <span className="text-xs text-muted-foreground">
                {t("table.notLinked")}
              </span>
            );
          }

          return (
            <div className="min-w-0 max-w-[155px] space-y-0.5 xl:max-w-[170px] 2xl:max-w-xs">
              <Link
                href={
                  linked.kind === ProductVariantKind.BUNDLE
                    ? `/sets/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
                    : `/products/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
                }
                className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {linked.productName}
              </Link>
              <div className="flex min-w-0 items-center gap-x-2 text-xs text-muted-foreground">
                <span translate="no" className="truncate font-mono">
                  {linked.sku}
                </span>
                {linked.lastSyncedStock !== null ? (
                  <span className="shrink-0 tabular-nums">
                    {t("table.syncedStock", {
                      stock: linked.lastSyncedStock,
                    })}
                  </span>
                ) : null}
                {linked.maxPublishedStock !== null ? (
                  <Badge
                    variant="outline"
                    className="shrink-0 px-1.5 py-0 text-[11px] tabular-nums"
                  >
                    {t("stockCap.badge", { max: linked.maxPublishedStock })}
                  </Badge>
                ) : null}
              </div>
              {linked.lastSyncError ? (
                <p
                  title={sanitizeDiagnosticText(linked.lastSyncError)}
                  className="truncate text-xs text-destructive"
                >
                  {isSafeDomainDetail(linked.lastSyncError)
                    ? linked.lastSyncError
                    : t("syncStatus.FAILED")}
                </p>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor("availableStock", {
        header: () => (
          <span className="ml-auto block max-w-16 text-right leading-tight whitespace-normal">
            {t("columns.stock")}
          </span>
        ),
        cell: ({ getValue }) => (
          <div className="text-right font-medium tabular-nums">
            {getValue()}
          </div>
        ),
      }),
      columnHelper.accessor("priceGross", {
        header: () => (
          <span className="block text-right">{t("columns.price")}</span>
        ),
        cell: ({ row }) => {
          const offer = row.original;
          const linked = offer.linkedVariant;
          const hasCost =
            canViewMargin &&
            linked !== null &&
            linked.purchasePriceGross !== null &&
            linked.purchasePriceGross !== undefined;
          const costCurrency = (
            linked?.currency ?? offer.currency
          ).toUpperCase();
          const currencyMatches =
            hasCost && costCurrency === offer.currency.toUpperCase();
          const margin = currencyMatches
            ? computeVariantMargin(offer.priceGross, linked?.purchasePriceGross)
            : null;

          return (
            <div className="space-y-0.5 text-right whitespace-nowrap tabular-nums">
              <div className="font-medium text-foreground">
                {formatMoney(offer.priceGross, offer.currency, locale)}
              </div>
              {hasCost && margin ? (
                <div
                  title={t("table.marginTooltip")}
                  className={cn(
                    "text-xs font-medium",
                    getMarginToneClass(
                      margin.profitPerUnit,
                      margin.marginPercent,
                    ),
                  )}
                >
                  {`${margin.profitPerUnit > 0 ? "+" : ""}${formatMoney(
                    margin.profitPerUnit,
                    offer.currency,
                    locale,
                  )}${
                    margin.marginPercent !== null
                      ? ` (${formatPercent(margin.marginPercent, locale)})`
                      : ""
                  }`}
                </div>
              ) : null}
              {hasCost && currencyMatches && linked?.purchasePriceGross ? (
                <div className="text-[11px] text-muted-foreground">
                  {linked.kind === ProductVariantKind.BUNDLE
                    ? t("table.setCostLabel", {
                        cost: formatMoney(
                          linked.purchasePriceGross,
                          costCurrency,
                          locale,
                        ),
                      })
                    : t("table.costLabel", {
                        cost: formatMoney(
                          linked.purchasePriceGross,
                          costCurrency,
                          locale,
                        ),
                      })}
                </div>
              ) : hasCost && !currencyMatches ? (
                <div className="text-[11px] text-amber-700 dark:text-amber-400">
                  {t("table.currencyMismatch")}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">{tTable("operations")}</span>,
        cell: ({ row }) => {
          const offer = row.original;
          const linked = offer.linkedVariant;
          const isArchived = offer.publicationStatus === "ARCHIVED";
          const canSyncStock = Boolean(
            linked && linked.syncStockEnabled && !isSyncingStock && !isArchived,
          );
          const syncDisabledReason = isArchived
            ? t("actions.disabledArchived")
            : !linked
              ? t("actions.disabledNotLinked")
              : !linked.syncStockEnabled
                ? t("actions.disabledSyncOff")
                : undefined;

          return (
            <DataTableRowActions
              ariaLabel={tTable("rowActionsLabel", {
                label: offer.externalOfferId,
              })}
              primaryAction={
                linked
                  ? {
                      id: "inline-sync-stock",
                      label: t("actions.syncStockNow"),
                      icon: <RefreshCw aria-hidden="true" className="size-4" />,
                      disabled: !canSyncStock,
                      disabledReason: syncDisabledReason,
                      onSelect: () => onSyncListingStock(offer),
                    }
                  : {
                      id: "inline-pair",
                      label: t("pairButton"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      disabled: isArchived,
                      disabledReason: isArchived
                        ? t("actions.disabledArchived")
                        : undefined,
                      onSelect: () => onPairOffer(offer),
                    }
              }
              secondaryAction={{
                id: "inline-external",
                label: t("actions.openOnMarketplace"),
                icon: <ExternalLink aria-hidden="true" className="size-4" />,
                href: offer.externalUrl ?? undefined,
                external: true,
                hidden: !offer.externalUrl,
              }}
              groups={[
                {
                  id: "pairing",
                  items: [
                    {
                      id: "pair",
                      label: linked
                        ? t("actions.changeLinkedProduct")
                        : t("actions.linkToProduct"),
                      icon: <Link2 aria-hidden="true" className="size-4" />,
                      hidden: !linked,
                      disabled: isArchived,
                      disabledReason: isArchived
                        ? t("actions.disabledArchived")
                        : undefined,
                      onSelect: () => onPairOffer(offer),
                    },
                    ...(linked && onToggleSyncStock
                      ? [
                          {
                            id: "toggle-sync-stock",
                            label: linked.syncStockEnabled
                              ? t("actions.disableStockSync")
                              : t("actions.enableStockSync"),
                            icon: (
                              <RefreshCw
                                aria-hidden="true"
                                className="size-4"
                              />
                            ),
                            disabled: isTogglingSyncStock || isArchived,
                            disabledReason: isArchived
                              ? t("actions.disabledArchived")
                              : undefined,
                            onSelect: () => onToggleSyncStock(offer),
                          },
                        ]
                      : []),
                    ...(offerMaxStockEnabled && onSetStockCap
                      ? [
                          {
                            id: "set-stock-cap",
                            label:
                              linked?.maxPublishedStock !== null &&
                              linked?.maxPublishedStock !== undefined
                                ? t("stockCap.editAction", {
                                    max: linked.maxPublishedStock,
                                  })
                                : t("stockCap.setAction"),
                            icon: (
                              <SlidersHorizontal
                                aria-hidden="true"
                                className="size-4"
                              />
                            ),
                            disabled: !linked || isArchived,
                            disabledReason: isArchived
                              ? t("actions.disabledArchived")
                              : !linked
                                ? t("actions.disabledNotLinked")
                                : undefined,
                            onSelect: () => onSetStockCap(offer),
                          },
                        ]
                      : []),
                  ],
                },
                {
                  id: "inspect",
                  items: [
                    {
                      id: "open-product",
                      label: t("actions.viewLinkedProduct"),
                      icon: <Package aria-hidden="true" className="size-4" />,
                      hidden: !linked,
                      href: linked
                        ? linked.kind === ProductVariantKind.BUNDLE
                          ? `/sets/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
                          : `/products/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
                        : undefined,
                    },
                  ],
                },
                {
                  id: "destructive",
                  items: [
                    {
                      id: "unlink",
                      label: t("actions.unlinkOffer"),
                      icon: <Unlink aria-hidden="true" className="size-4" />,
                      variant: "destructive",
                      hidden: !linked,
                      onSelect: () => onRequestUnpair(offer),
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
      canViewMargin,
      expandedOfferId,
      isSyncingStock,
      isTogglingSyncStock,
      locale,
      offerMaxStockEnabled,
      onOpenDetail,
      onPairOffer,
      onRequestUnpair,
      onSetStockCap,
      onSyncListingStock,
      onToggleSyncStock,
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

  // Reference OfferSyncStatus to keep unused-import linting clean if needed
  void OfferSyncStatus;

  return (
    <div className="space-y-3">
      <div className="md:hidden">
        <OfferMobileCards
          offers={offers}
          rowSelection={rowSelection}
          onRowSelectionChange={onRowSelectionChange}
          onPairOffer={onPairOffer}
          onRequestUnpair={onRequestUnpair}
          onSyncListingStock={onSyncListingStock}
          onSetStockCap={onSetStockCap}
          onToggleSyncStock={onToggleSyncStock}
          isSyncingStock={isSyncingStock}
          isTogglingSyncStock={isTogglingSyncStock}
        />
      </div>

      <div className="hidden md:block">
        <DataTable
          table={table}
          caption={t("table.caption")}
          captionId="marketplace-offers-table-caption"
          expandedRowId={expandedOfferId}
          getRowId={(row) => row.id}
          getExpandedPanelId={(rowId) => `offer-expanded-${rowId}`}
          onRowClick={(offer) => onOpenDetail(offer.id)}
          renderExpandedRow={renderExpandedRow}
        />
      </div>

      <DataTablePagination
        loadedCount={offers.length}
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
