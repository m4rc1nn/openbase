"use client";

import Link from "next/link";
import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";
import {
  ProductVariantKind,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import {
  ExternalLink,
  Link2,
  MoreHorizontal,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { TechnicalDetailsDisclosure } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOfferLinkStatusTone,
  mapOfferSyncStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";

export interface OfferMobileCardsProps {
  readonly offers: readonly MarketplaceOfferSummary[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly onPairOffer: (offer: MarketplaceOfferSummary) => void;
  readonly onRequestUnpair: (offer: MarketplaceOfferSummary) => void;
  readonly onSyncListingStock: (offer: MarketplaceOfferSummary) => void;
  readonly onSetStockCap?: (offer: MarketplaceOfferSummary) => void;
  readonly onToggleSyncStock?: (offer: MarketplaceOfferSummary) => void;
  readonly isSyncingStock: boolean;
  readonly isTogglingSyncStock?: boolean;
}

export function OfferMobileCards({
  offers,
  rowSelection,
  onRowSelectionChange,
  onPairOffer,
  onRequestUnpair,
  onSyncListingStock,
  onSetStockCap,
  onToggleSyncStock,
  isSyncingStock,
  isTogglingSyncStock = false,
}: OfferMobileCardsProps) {
  const t = useTranslations("marketplaceOffers");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const { features } = useAuth();
  const offerMaxStockEnabled = features.offerMaxStock;

  const selectedCount = offers.reduce(
    (count, offer) => count + (rowSelection[offer.id] ? 1 : 0),
    0,
  );
  const allSelected = offers.length > 0 && selectedCount === offers.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const handleToggleAll = (checked: boolean) => {
    if (checked) {
      const next: RowSelectionState = {};
      for (const offer of offers) {
        next[offer.id] = true;
      }
      onRowSelectionChange(next);
    } else {
      onRowSelectionChange({});
    }
  };

  const handleToggleOne = (id: string, checked: boolean) => {
    onRowSelectionChange((prev) => {
      if (checked) {
        return { ...prev, [id]: true };
      }
      return Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== id),
      );
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 px-1">
        <Checkbox
          checked={allSelected}
          indeterminate={someSelected}
          onCheckedChange={(checked) => handleToggleAll(checked === true)}
          aria-label={tTable("selectAllVisible")}
        />
        <span className="text-xs text-muted-foreground">
          {tTable("selectAllVisible")} ({offers.length})
        </span>
      </div>

      <div className="space-y-3">
        {offers.map((offer) => {
          const isSelected = Boolean(rowSelection[offer.id]);
          const linked = offer.linkedVariant;
          const isArchived = offer.publicationStatus === "ARCHIVED";
          const canSyncStock =
            Boolean(linked?.syncStockEnabled) && !isArchived && !isSyncingStock;
          const linkedHref = linked
            ? linked.kind === ProductVariantKind.BUNDLE
              ? `/sets/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
              : `/products/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
            : null;

          return (
            <article
              key={offer.id}
              className={cn(
                "overflow-hidden rounded-xl border bg-card shadow-xs transition-colors",
                isSelected
                  ? "border-primary/70 ring-1 ring-primary/25"
                  : "border-border",
              )}
            >
              <div className="flex items-start gap-2.5 p-3">
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    handleToggleOne(offer.id, checked === true)
                  }
                  aria-label={tTable("selectRow", {
                    label: offer.externalOfferId,
                  })}
                  className="mt-1 shrink-0"
                />
                <EntityThumbnail
                  src={offer.imageUrl}
                  alt={offer.name}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="line-clamp-2 text-sm leading-snug font-semibold text-foreground">
                    {offer.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {offer.integrationName}
                    </span>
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
                    {isArchived ? (
                      <Badge
                        variant="outline"
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {offer.publicationStatus}
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="space-y-2 border-t border-border/60 px-3 py-2.5 text-xs tabular-nums">
                {linked?.lastSyncError ? (
                  isSafeDomainDetail(linked.lastSyncError) ? (
                    <p className="break-words rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                      {linked.lastSyncError}
                    </p>
                  ) : (
                    <div className="space-y-1 rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                      <p>{t("syncStatus.FAILED")}</p>
                      <TechnicalDetailsDisclosure
                        details={{
                          rawDetail: sanitizeDiagnosticText(
                            linked.lastSyncError,
                          ),
                        }}
                      />
                    </div>
                  )
                ) : null}
                {offer.externalSku ? (
                  <div
                    translate="no"
                    className="break-all font-mono text-[11px] text-muted-foreground"
                  >
                    SKU: {offer.externalSku}
                  </div>
                ) : null}

                {linked && linkedHref ? (
                  <Link
                    href={linkedHref}
                    className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                  >
                    <Package aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">{linked.variantName}</span>
                  </Link>
                ) : null}

                <div className="grid grid-cols-2 gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.price")}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {formatMoney(offer.priceGross, offer.currency, locale)}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-3">
                    <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("columns.stock")}
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {offer.availableStock}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
                {linked ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 flex-1 gap-1.5"
                    disabled={!canSyncStock}
                    onClick={() => onSyncListingStock(offer)}
                  >
                    <RefreshCw aria-hidden="true" className="size-3.5" />
                    <span>{t("actions.syncStockNow")}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    className="h-9 flex-1 gap-1.5"
                    disabled={isArchived}
                    onClick={() => onPairOffer(offer)}
                  >
                    <Link2 aria-hidden="true" className="size-3.5" />
                    <span>{t("pairButton")}</span>
                  </Button>
                )}

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={tTable("rowActionsLabel", {
                          label: offer.externalOfferId,
                        })}
                      />
                    }
                  >
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    {linked ? (
                      <DropdownMenuItem
                        disabled={isArchived}
                        onClick={() => onPairOffer(offer)}
                      >
                        <Link2 aria-hidden="true" className="size-4" />
                        <span>{t("actions.changeLinkedProduct")}</span>
                      </DropdownMenuItem>
                    ) : null}
                    {linked && onToggleSyncStock ? (
                      <DropdownMenuItem
                        disabled={isTogglingSyncStock || isArchived}
                        onClick={() => onToggleSyncStock(offer)}
                      >
                        <RefreshCw aria-hidden="true" className="size-4" />
                        <span>
                          {linked.syncStockEnabled
                            ? t("actions.disableStockSync")
                            : t("actions.enableStockSync")}
                        </span>
                      </DropdownMenuItem>
                    ) : null}
                    {offerMaxStockEnabled && onSetStockCap && linked ? (
                      <DropdownMenuItem
                        disabled={isArchived}
                        onClick={() => onSetStockCap(offer)}
                      >
                        <SlidersHorizontal
                          aria-hidden="true"
                          className="size-4"
                        />
                        <span>
                          {linked.maxPublishedStock !== null &&
                          linked.maxPublishedStock !== undefined
                            ? t("stockCap.editAction", {
                                max: linked.maxPublishedStock,
                              })
                            : t("stockCap.setAction")}
                        </span>
                      </DropdownMenuItem>
                    ) : null}
                    {offer.externalUrl ? (
                      <DropdownMenuItem
                        render={
                          <a
                            href={offer.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          />
                        }
                      >
                        <ExternalLink aria-hidden="true" className="size-4" />
                        <span>{t("actions.openOnMarketplace")}</span>
                      </DropdownMenuItem>
                    ) : null}
                    {linked ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => onRequestUnpair(offer)}
                        >
                          <Unlink aria-hidden="true" className="size-4" />
                          <span>{t("actions.unlinkOffer")}</span>
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
