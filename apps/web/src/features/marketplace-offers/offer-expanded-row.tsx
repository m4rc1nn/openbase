"use client";

import Link from "next/link";
import type { MarketplaceOfferSummary } from "@openbase/contracts";
import {
  ExternalLink,
  Link2,
  RefreshCw,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { TechnicalDetailsDisclosure } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { formatTimestamp } from "@/lib/formatters";
import { toSafeExternalUrl } from "@/lib/safe-url";

export interface OfferExpandedRowProps {
  readonly offer: MarketplaceOfferSummary;
  readonly onPair: (offer: MarketplaceOfferSummary) => void;
  readonly onSyncStock: (offer: MarketplaceOfferSummary) => void;
  readonly onUnpair: (offer: MarketplaceOfferSummary) => void;
  readonly onSetStockCap?: (offer: MarketplaceOfferSummary) => void;
  readonly onToggleSyncStock?: (offer: MarketplaceOfferSummary) => void;
  readonly isSyncingStock?: boolean;
  readonly isTogglingSyncStock?: boolean;
}

export function OfferExpandedRow({
  offer,
  onPair,
  onSyncStock,
  onUnpair,
  onSetStockCap,
  onToggleSyncStock,
  isSyncingStock = false,
  isTogglingSyncStock = false,
}: OfferExpandedRowProps) {
  const t = useTranslations("marketplaceOffers");
  const locale = useLocale();
  const { offerMaxStock: offerMaxStockEnabled } = useFeatureFlags();
  const linked = offer.linkedVariant;
  const isArchived = offer.publicationStatus === "ARCHIVED";

  return (
    <div className="space-y-2 border-t bg-muted/20 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
          {offer.ean ? (
            <span className="font-mono text-[11px]">EAN: {offer.ean}</span>
          ) : null}
          <span>
            {t("detail.lastFetched")}:{" "}
            <span className="text-foreground">
              {formatTimestamp(offer.lastFetchedAt, locale)}
            </span>
          </span>
          {linked ? (
            <>
              <span>
                {t("columns.linkedVariant")}:{" "}
                <Link
                  href={`/products/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {linked.productName}
                  {linked.variantName &&
                  linked.variantName !== linked.productName
                    ? ` · ${linked.variantName}`
                    : ""}
                </Link>
              </span>
              {linked.lastSyncedAt ? (
                <span>{formatTimestamp(linked.lastSyncedAt, locale)}</span>
              ) : null}
              {linked.maxPublishedStock !== null ? (
                <Badge
                  variant="outline"
                  className="px-1.5 py-0 text-[11px] tabular-nums"
                >
                  {t("stockCap.badge", { max: linked.maxPublishedStock })}
                </Badge>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!linked ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={isArchived}
              title={isArchived ? t("actions.disabledArchived") : undefined}
              onClick={() => onPair(offer)}
            >
              <Link2 aria-hidden="true" className="size-3.5" />
              <span>{t("actions.linkToProduct")}</span>
            </Button>
          ) : (
            <>
              {offerMaxStockEnabled && onSetStockCap ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={isArchived}
                  title={isArchived ? t("actions.disabledArchived") : undefined}
                  onClick={() => onSetStockCap(offer)}
                >
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                  <span>
                    {linked.maxPublishedStock !== null
                      ? t("stockCap.editAction", {
                          max: linked.maxPublishedStock,
                        })
                      : t("stockCap.setAction")}
                  </span>
                </Button>
              ) : null}
              {onToggleSyncStock ? (
                <Button
                  type="button"
                  size="xs"
                  variant={linked.syncStockEnabled ? "outline" : "default"}
                  disabled={isTogglingSyncStock || isArchived}
                  title={isArchived ? t("actions.disabledArchived") : undefined}
                  onClick={() => onToggleSyncStock(offer)}
                >
                  <span>
                    {linked.syncStockEnabled
                      ? t("actions.disableStockSync")
                      : t("actions.enableStockSync")}
                  </span>
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={
                  !linked.syncStockEnabled || isSyncingStock || isArchived
                }
                title={
                  isArchived
                    ? t("actions.disabledArchived")
                    : !linked.syncStockEnabled
                      ? t("actions.disabledSyncOff")
                      : undefined
                }
                onClick={() => onSyncStock(offer)}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>{t("actions.syncStockNow")}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => onUnpair(offer)}
              >
                <Unlink aria-hidden="true" className="size-3.5" />
                <span>{t("actions.unlinkOffer")}</span>
              </Button>
            </>
          )}
          {(() => {
            const safeUrl = toSafeExternalUrl(offer.externalUrl);
            return safeUrl ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "outline", size: "xs" })}
              >
                <ExternalLink aria-hidden="true" className="size-3.5" />
                <span>{t("actions.openOnMarketplace")}</span>
              </a>
            ) : null;
          })()}
        </div>
      </div>

      {linked?.lastSyncError ? (
        isSafeDomainDetail(linked.lastSyncError) ? (
          <p className="break-words text-destructive">{linked.lastSyncError}</p>
        ) : (
          <div className="space-y-1 text-destructive">
            <p>{t("syncStatus.FAILED")}</p>
            <TechnicalDetailsDisclosure
              details={{
                rawDetail: sanitizeDiagnosticText(linked.lastSyncError),
              }}
            />
          </div>
        )
      ) : null}
    </div>
  );
}
