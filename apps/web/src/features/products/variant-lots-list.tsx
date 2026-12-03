"use client";

import { CalendarClock, Layers } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Badge } from "@/components/ui/badge";
import { useInventoryLots } from "@/features/inventory/use-inventory-queries";
import { formatTimestamp } from "@/lib/formatters";
import { classifyExpiryDate } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";

export interface VariantLotsListProps {
  readonly variantId: string;
}

export function VariantLotsList({ variantId }: VariantLotsListProps) {
  const t = useTranslations("products.expiry");
  const locale = useLocale();

  const lotsQuery = useInventoryLots({
    variantId,
    activeOnly: true,
    limit: 50,
  });

  const lots = lotsQuery.data?.data ?? [];
  const dispatchRankByLotId = new Map<string, number>();
  let nextRank = 1;
  for (const lot of lots) {
    if (classifyExpiryDate(lot.expiresAt) !== "expired") {
      dispatchRankByLotId.set(lot.id, nextRank);
      nextRank += 1;
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Layers aria-hidden="true" className="size-3.5" />
          <span>{t("lotsHeading")}</span>
        </span>
        <span className="text-[11px] font-normal">{t("fefoOrderHint")}</span>
      </div>

      {lotsQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("lotsHeading")} rows={2} />
      ) : lots.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("noActiveLots")}</p>
      ) : (
        <div className="space-y-1.5">
          {lots.map((lot) => {
            const dispatchRank = dispatchRankByLotId.get(lot.id) ?? null;
            const isExpired = dispatchRank === null;
            const isNextOnDispatch = dispatchRank === 1;

            return (
              <div
                key={lot.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isExpired ? (
                      <Badge
                        variant="destructive"
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {t("skippedOnSalesBadge")}
                      </Badge>
                    ) : (
                      <Badge
                        variant={isNextOnDispatch ? "secondary" : "outline"}
                        className="px-1.5 py-0 text-[10px] tabular-nums"
                      >
                        {isNextOnDispatch
                          ? t("nextFefoBadge")
                          : t("lotSequenceBadge", { index: dispatchRank })}
                      </Badge>
                    )}
                    {lot.isInherited ? (
                      <span className="font-medium text-foreground">
                        {t("inheritedLotLabel")}
                      </span>
                    ) : (
                      <span className="font-medium text-foreground tabular-nums">
                        {t("receivedAtLabel", {
                          date: formatTimestamp(lot.receivedAt, locale),
                        })}
                      </span>
                    )}
                  </div>
                  {lot.isInherited ? (
                    <p className="text-[11px] text-muted-foreground">
                      {t("inheritedLotHint", {
                        date: formatTimestamp(lot.receivedAt, locale),
                      })}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {lot.expiresAt ? (
                    <ExpiryBadge expiresAt={lot.expiresAt} />
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <CalendarClock aria-hidden="true" className="size-3" />
                      <span>{t("noExpiry")}</span>
                    </span>
                  )}
                  <Badge
                    variant="outline"
                    className="px-1.5 py-0 text-[11px] font-semibold tabular-nums"
                  >
                    {t("lotRemaining", {
                      remaining: lot.remainingQuantity,
                      initial: lot.initialQuantity,
                    })}
                  </Badge>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
