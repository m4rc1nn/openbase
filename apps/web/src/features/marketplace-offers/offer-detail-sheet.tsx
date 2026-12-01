"use client";

import Link from "next/link";
import type { MarketplaceOfferSummary } from "@openbase/contracts";
import {
  AlertCircle,
  ExternalLink,
  Link2,
  Package,
  RefreshCw,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOfferLinkStatusTone,
  mapOfferSyncStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import { useMarketplaceOfferDetail } from "./use-marketplace-offers-queries";

export interface OfferDetailSheetProps {
  readonly offerId: string | null;
  readonly onClose: () => void;
  readonly onPairOffer: (offer: MarketplaceOfferSummary) => void;
  readonly onRequestUnpair: (offer: MarketplaceOfferSummary) => void;
  readonly onSyncListingStock: (offer: MarketplaceOfferSummary) => void;
  readonly isSyncingStock: boolean;
}

export function OfferDetailSheet({
  offerId,
  onClose,
  onPairOffer,
  onRequestUnpair,
  onSyncListingStock,
  isSyncingStock,
}: OfferDetailSheetProps) {
  const t = useTranslations("marketplaceOffers");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const detailQuery = useMarketplaceOfferDetail(offerId);
  const offer = detailQuery.data;

  return (
    <Sheet open={Boolean(offerId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto overscroll-contain p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-6 py-4">
          <div className="flex items-start gap-3 pr-8">
            {offer ? (
              <EntityThumbnail
                src={offer.imageUrl}
                alt={offer.name}
                size="md"
              />
            ) : null}
            <div className="min-w-0 space-y-1">
              <SheetTitle className="text-base">
                {offer ? offer.name : t("detail.fallbackTitle")}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
                {offer ? (
                  <>
                    <span>{offer.integrationName}</span>
                    <span>·</span>
                    <span translate="no" className="font-mono">
                      #{offer.externalOfferId}
                    </span>
                  </>
                ) : (
                  t("detail.fallbackDescription")
                )}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="space-y-5 p-6">
          {detailQuery.isPending ? (
            <div aria-busy="true" className="space-y-3">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-28 w-full rounded-lg" />
              <Skeleton className="h-32 w-full rounded-lg" />
            </div>
          ) : detailQuery.error ? (
            <ProblemAlert
              error={detailQuery.error}
              showIcon
              className="rounded-xl p-4 text-sm"
              title={t("detail.loadErrorTitle")}
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void detailQuery.refetch()}
                >
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                  <span>{tCommon("retry")}</span>
                </Button>
              }
            />
          ) : offer ? (
            <>
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      label={
                        offer.linkedVariant
                          ? t("filterLinked")
                          : t("filterUnlinked")
                      }
                      tone={mapOfferLinkStatusTone(
                        offer.linkedVariant ? "LINKED" : "UNLINKED",
                      )}
                    />
                    {offer.linkedVariant ? (
                      <StatusBadge
                        label={t(
                          `syncStatus.${offer.linkedVariant.syncStatus}`,
                        )}
                        tone={mapOfferSyncStatusTone(
                          offer.linkedVariant.syncStatus,
                        )}
                      />
                    ) : null}
                    <Badge variant="outline">{offer.publicationStatus}</Badge>
                  </div>
                  <span className="text-base font-semibold tabular-nums">
                    {formatMoney(offer.priceGross, offer.currency, locale)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onPairOffer(offer)}
                  >
                    <Link2 aria-hidden="true" className="size-3.5" />
                    <span>
                      {offer.linkedVariant
                        ? t("actions.changeLinkedProduct")
                        : t("actions.linkToProduct")}
                    </span>
                  </Button>

                  {offer.linkedVariant ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={
                          !offer.linkedVariant.syncStockEnabled ||
                          isSyncingStock
                        }
                        onClick={() => onSyncListingStock(offer)}
                      >
                        <RefreshCw aria-hidden="true" className="size-3.5" />
                        <span>{t("actions.syncStockNow")}</span>
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => onRequestUnpair(offer)}
                      >
                        <Unlink aria-hidden="true" className="size-3.5" />
                        <span>{t("actions.unlinkOffer")}</span>
                      </Button>
                    </>
                  ) : null}

                  {offer.externalUrl ? (
                    <a
                      href={offer.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      <span>{t("actions.openOnMarketplace")}</span>
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  ) : null}
                </div>
              </section>

              <Separator />

              <section className="grid gap-3 rounded-lg border bg-muted/20 p-3.5 text-xs sm:grid-cols-2">
                <div>
                  <div className="text-muted-foreground">
                    {t("columns.externalSku")}
                  </div>
                  <div translate="no" className="mt-0.5 font-mono font-medium">
                    {offer.externalSku ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">EAN</div>
                  <div translate="no" className="mt-0.5 font-mono font-medium">
                    {offer.ean ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">
                    {t("columns.stock")}
                  </div>
                  <div className="mt-0.5 font-medium tabular-nums">
                    {offer.availableStock}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">
                    {t("detail.lastFetched")}
                  </div>
                  <div className="mt-0.5 tabular-nums">
                    {formatTimestamp(offer.lastFetchedAt, locale)}
                  </div>
                </div>
              </section>

              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold">
                  {t("detail.linkedVariantHeading")}
                </h3>

                {offer.linkedVariant ? (
                  <div className="space-y-3 rounded-lg border p-3.5 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium">
                          {offer.linkedVariant.productName}
                        </div>
                        <div
                          translate="no"
                          className="font-mono text-xs text-muted-foreground"
                        >
                          SKU: {offer.linkedVariant.sku}
                          {offer.linkedVariant.ean
                            ? ` · EAN: ${offer.linkedVariant.ean}`
                            : ""}
                        </div>
                      </div>
                      <Link
                        href={`/products?productId=${encodeURIComponent(offer.linkedVariant.productId)}`}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        <Package aria-hidden="true" className="size-3.5" />
                        <span>{t("actions.viewLinkedProduct")}</span>
                      </Link>
                    </div>

                    <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                      <div>
                        {t("detail.lastSyncedStock")}:{" "}
                        <span className="font-medium text-foreground tabular-nums">
                          {offer.linkedVariant.lastSyncedStock ?? "—"}
                        </span>
                      </div>
                      <div>
                        {t("detail.lastSyncedAt")}:{" "}
                        <span className="font-medium text-foreground tabular-nums">
                          {offer.linkedVariant.lastSyncedAt
                            ? formatTimestamp(
                                offer.linkedVariant.lastSyncedAt,
                                locale,
                              )
                            : "—"}
                        </span>
                      </div>
                    </div>

                    {offer.linkedVariant.lastSyncError ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive"
                      >
                        <AlertCircle
                          aria-hidden="true"
                          className="mt-0.5 size-3.5 shrink-0"
                        />
                        <span>{offer.linkedVariant.lastSyncError}</span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("detail.notLinkedHint")}
                  </p>
                )}
              </section>

              {offer.linkedVariant || Object.keys(offer.rawData).length > 0 ? (
                <>
                  <Separator />
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                      {t("detail.rawPayloadLabel")}
                    </summary>
                    <div className="mt-2 space-y-2">
                      {offer.linkedVariant ? (
                        <div className="text-xs text-muted-foreground">
                          {t("detail.syncVersion")}:{" "}
                          <span className="font-mono font-medium text-foreground">
                            v{offer.linkedVariant.lastSyncedVersion} / req v
                            {offer.linkedVariant.requestedVersion}
                          </span>
                        </div>
                      ) : null}
                      {Object.keys(offer.rawData).length > 0 ? (
                        <pre className="max-h-60 overflow-auto rounded-md bg-muted/50 p-2.5 font-mono text-[11px] leading-relaxed">
                          {JSON.stringify(offer.rawData, null, 2)}
                        </pre>
                      ) : null}
                    </div>
                  </details>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
