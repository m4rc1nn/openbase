"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { DeliveryStatus, type DeliverySummary } from "@openbase/contracts";
import { ArrowUpRight, MoreHorizontal, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  StatusBadge,
  mapDeliveryStatusTone,
} from "@/components/openbase/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  formatLocalDate,
  formatMoney,
  formatTimestamp,
} from "@/lib/formatters";
import { prefetchDeliveryDetail } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

export interface DeliveryMobileCardsProps {
  readonly deliveries: readonly DeliverySummary[];
  readonly canWriteInventory: boolean;
  readonly canReceiveDeliveries: boolean;
  readonly onDelete: (delivery: DeliverySummary) => void;
}

export function DeliveryMobileCards({
  deliveries,
  canWriteInventory,
  canReceiveDeliveries,
  onDelete,
}: DeliveryMobileCardsProps) {
  const t = useTranslations("deliveries");
  const tOrders = useTranslations("orders");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const queryClient = useQueryClient();

  return (
    <div className="space-y-3">
      {deliveries.map((delivery) => {
        const isDraft = delivery.status === DeliveryStatus.DRAFT;
        const editHref = `/deliveries/${encodeURIComponent(delivery.id)}`;
        const receiveHref = `/deliveries/${encodeURIComponent(delivery.id)}?mode=receive`;
        const isDeleteBlocked = !isDraft && delivery.consumedQuantity > 0;

        const dateDisplay = isDraft
          ? delivery.plannedAt
            ? formatLocalDate(delivery.plannedAt, locale)
            : t("table.noEta")
          : delivery.receivedAt
            ? formatTimestamp(delivery.receivedAt, locale)
            : "—";

        return (
          <article
            key={delivery.id}
            className="overflow-hidden rounded-xl border border-border bg-card shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3.5 py-3">
              <div className="min-w-0 space-y-0.5">
                <Link
                  href={editHref}
                  onFocus={() =>
                    prefetchDeliveryDetail(queryClient, delivery.id)
                  }
                  translate="no"
                  className="font-mono text-sm font-semibold text-foreground hover:underline"
                >
                  {delivery.number}
                </Link>
                {delivery.externalDocumentNumber ? (
                  <div
                    translate="no"
                    className="truncate text-[11px] text-muted-foreground"
                  >
                    {delivery.externalDocumentNumber}
                  </div>
                ) : delivery.plannedNumber ? (
                  <div
                    translate="no"
                    className="truncate font-mono text-[11px] text-muted-foreground"
                  >
                    {t("table.fromPlanned", { number: delivery.plannedNumber })}
                  </div>
                ) : null}
              </div>
              <StatusBadge
                label={isDraft ? t("status.DRAFT") : t("status.RECEIVED")}
                tone={mapDeliveryStatusTone(
                  isDraft ? DeliveryStatus.DRAFT : DeliveryStatus.RECEIVED,
                )}
              />
            </div>

            <div className="space-y-2.5 px-3.5 py-3 text-xs tabular-nums">
              <div className="text-foreground">
                {t("table.itemsSummary", {
                  items: delivery.itemsCount,
                  qty: delivery.totalQuantity,
                })}
                {delivery.supplierName ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {delivery.supplierName}
                  </span>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                    {t("columns.date")}
                  </div>
                  <div className="font-medium text-foreground">
                    {dateDisplay}
                  </div>
                </div>
                <div className="min-w-0 space-y-0.5 border-l border-border/70 pl-3">
                  <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                    {t("columns.totalValue")}
                  </div>
                  <div className="font-semibold text-foreground">
                    {delivery.totalPurchaseGross !== null && delivery.currency
                      ? formatMoney(
                          delivery.totalPurchaseGross,
                          delivery.currency,
                          locale,
                        )
                      : t("table.noValue")}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
              {isDraft && canReceiveDeliveries ? (
                <Link
                  href={receiveHref}
                  className={cn(
                    buttonVariants({ variant: "default", size: "sm" }),
                    "h-9 flex-1",
                  )}
                >
                  {t("table.receiveAction")}
                </Link>
              ) : null}
              <Link
                href={editHref}
                onFocus={() => prefetchDeliveryDetail(queryClient, delivery.id)}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "h-9 gap-1 px-3",
                  !(isDraft && canReceiveDeliveries) && "flex-1",
                )}
              >
                <span>{tOrders("table.detailsShort")}</span>
                <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
              {canWriteInventory ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={tTable("rowActionsLabel", {
                          label: delivery.number,
                        })}
                      />
                    }
                  >
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={isDeleteBlocked}
                      onClick={() => onDelete(delivery)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                      <span>{t("deleteDelivery")}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
