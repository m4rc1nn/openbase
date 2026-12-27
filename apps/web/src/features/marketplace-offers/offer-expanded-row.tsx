"use client";

import Link from "next/link";
import {
  ProductVariantKind,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import { useLocale, useTranslations } from "next-intl";
import { TechnicalDetailsDisclosure } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
import {
  isSafeDomainDetail,
  sanitizeDiagnosticText,
} from "@/lib/api/human-errors";
import { formatTimestamp } from "@/lib/formatters";

export interface OfferExpandedRowProps {
  readonly offer: MarketplaceOfferSummary;
}

export function OfferExpandedRow({ offer }: OfferExpandedRowProps) {
  const t = useTranslations("marketplaceOffers");
  const locale = useLocale();
  const linked = offer.linkedVariant;
  const linkedHref = linked
    ? linked.kind === ProductVariantKind.BUNDLE
      ? `/sets/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
      : `/products/${encodeURIComponent(linked.productId)}?variantId=${encodeURIComponent(linked.variantId)}`
    : null;

  return (
    <div className="space-y-2 border-t bg-muted/20 px-4 py-3 text-xs">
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
        {linked && linkedHref ? (
          <>
            <span>
              {t("columns.linkedVariant")}:{" "}
              <Link
                href={linkedHref}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {linked.productName}
                {linked.variantName && linked.variantName !== linked.productName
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
