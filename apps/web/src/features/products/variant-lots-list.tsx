"use client";

import { useState } from "react";
import Link from "next/link";
import {
  DeliveryStatus,
  type InventoryLot,
} from "@openbase/contracts";
import { CalendarClock, Layers, PackagePlus, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useInfiniteDeliveries } from "@/features/deliveries/use-deliveries-queries";
import { cn } from "@/lib/utils";
import { useInventoryLots } from "./use-inventory-queries";
import { formatTimestamp } from "@/lib/formatters";
import { classifyExpiryDate } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { VariantLotEditDialog } from "./variant-lot-edit-dialog";

export interface VariantLotsListProps {
  readonly variantId: string;
  readonly variantSku?: string;
  readonly plannedIncomingQuantity?: number;
}

export function VariantLotsList({
  variantId,
  variantSku,
  plannedIncomingQuantity = 0,
}: VariantLotsListProps) {
  const t = useTranslations("products.expiry");
  const locale = useLocale();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));

  const [showDepleted, setShowDepleted] = useState(false);
  const [editingLot, setEditingLot] = useState<InventoryLot | null>(null);

  const hasPlannedIncoming = plannedIncomingQuantity > 0;
  const plannedDeliveriesQuery = useInfiniteDeliveries(
    {
      status: DeliveryStatus.DRAFT,
      search: variantSku,
      limit: 10,
    },
    Boolean(hasPlannedIncoming && variantSku),
  );
  const plannedDeliveries = hasPlannedIncoming
    ? (plannedDeliveriesQuery.data?.pages.flatMap((page) => page.data) ?? [])
    : [];

  const activeLotsQuery = useInventoryLots({
    variantId,
    activeOnly: true,
    limit: 50,
  });
  const depletedLotsQuery = useInventoryLots(
    {
      variantId,
      activeOnly: false,
      depletedOnly: true,
      limit: 50,
    },
    showDepleted,
  );

  const activeLots = activeLotsQuery.data?.data ?? [];
  const activeLotIds = new Set(activeLots.map((lot) => lot.id));
  const depletedLots = showDepleted
    ? (depletedLotsQuery.data?.data ?? []).filter(
        (lot) => !activeLotIds.has(lot.id),
      )
    : [];
  const lots = [...activeLots, ...depletedLots];
  const dispatchRankByLotId = new Map<string, number>();
  let nextRank = 1;
  for (const lot of activeLots) {
    if (
      lot.remainingQuantity > 0 &&
      classifyExpiryDate(lot.expiresAt) !== "expired"
    ) {
      dispatchRankByLotId.set(lot.id, nextRank);
      nextRank += 1;
    }
  }

  return (
    <div className="space-y-2">
      {hasPlannedIncoming ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-500/30 bg-blue-500/5 px-2.5 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-blue-800 dark:text-blue-200">
            <PackagePlus aria-hidden="true" className="size-3.5 shrink-0" />
            <span>
              {t("plannedIncomingHeading", { count: plannedIncomingQuantity })}
            </span>
          </span>
          {plannedDeliveries.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {plannedDeliveries.map((delivery) => {
                const labelNumber = delivery.plannedNumber ?? delivery.number;
                return (
                  <Link
                    key={delivery.id}
                    href={`/deliveries/${encodeURIComponent(delivery.id)}`}
                    className="inline-flex items-center gap-1 rounded border border-blue-500/35 bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-blue-700 hover:bg-blue-500/10 dark:text-blue-300"
                  >
                    <span>
                      {t("plannedDeliveryBadge", { number: labelNumber })}
                    </span>
                    {delivery.plannedAt ? (
                      <span className="font-sans text-muted-foreground">
                        · {formatTimestamp(delivery.plannedAt, locale)}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Layers aria-hidden="true" className="size-3.5" />
          <span>{t("lotsHeading")}</span>
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[11px] font-normal">{t("fefoOrderHint")}</span>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-normal text-foreground">
            <Checkbox
              checked={showDepleted}
              onCheckedChange={(checked) => setShowDepleted(checked === true)}
            />
            <span>{t("showDepleted")}</span>
          </label>
        </div>
      </div>

      {activeLotsQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("lotsHeading")} rows={2} />
      ) : lots.length === 0 &&
        !(showDepleted && depletedLotsQuery.isLoading) ? (
        <p className="text-xs text-muted-foreground">{t("noActiveLots")}</p>
      ) : (
        <div className="space-y-1.5">
          {lots.map((lot) => {
            const isDepleted = lot.remainingQuantity === 0;
            const dispatchRank = dispatchRankByLotId.get(lot.id) ?? null;
            const isNextOnDispatch = dispatchRank === 1;

            return (
              <div
                key={lot.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-2.5 py-2 text-xs",
                  isDepleted && "opacity-75",
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isDepleted ? (
                      <Badge
                        variant="outline"
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {t("depletedBadge")}
                      </Badge>
                    ) : dispatchRank === null ? (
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
                    {lot.deliveryId && lot.deliveryNumber ? (
                      <Link
                        href={`/deliveries/${encodeURIComponent(lot.deliveryId)}`}
                        className="inline-flex items-center rounded border border-border bg-muted/50 px-1.5 py-0 font-mono text-[10px] font-medium text-foreground hover:bg-muted"
                      >
                        {t("fromDeliveryBadge", {
                          number: lot.deliveryNumber,
                        })}
                      </Link>
                    ) : null}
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
                  {canWriteInventory ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-foreground"
                      title={t("editLotAria")}
                      aria-label={t("editLotAria")}
                      onClick={() => setEditingLot(lot)}
                    >
                      <Pencil aria-hidden="true" className="size-3.5" />
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <VariantLotEditDialog
        lot={editingLot}
        onClose={() => setEditingLot(null)}
      />
    </div>
  );
}
