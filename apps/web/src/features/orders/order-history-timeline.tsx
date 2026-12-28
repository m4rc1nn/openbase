"use client";

import type { OrderStatusHistoryEntry } from "@openbase/contracts";
import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { formatTimestamp } from "@/lib/formatters";
import { formatOrderHistoryReason } from "@/lib/system-reasons";

export interface OrderHistoryTimelineProps {
  readonly statusHistory: readonly OrderStatusHistoryEntry[];
}

type KnownActorType = "USER" | "WORKFLOW" | "SYSTEM" | "WEBHOOK" | "API_KEY";

function isKnownActorType(value: string): value is KnownActorType {
  return (
    value === "USER" ||
    value === "WORKFLOW" ||
    value === "SYSTEM" ||
    value === "WEBHOOK" ||
    value === "API_KEY"
  );
}

export function OrderHistoryTimeline({
  statusHistory,
}: OrderHistoryTimelineProps) {
  const tOrders = useTranslations("orders");
  const tReasons = useTranslations("orders.detail.systemReasons");
  const locale = useLocale();

  if (statusHistory.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
        {tOrders("detail.noHistory")}
      </p>
    );
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <ol className="space-y-3 border-l border-border pl-4">
        {statusHistory.map((entry) => {
          const actorLabel =
            entry.actorName && entry.actorName.trim().length > 0
              ? entry.actorName
              : isKnownActorType(entry.actorType)
                ? tOrders(`detail.actorTypes.${entry.actorType}`)
                : tOrders("detail.actorTypes.SYSTEM");

          return (
            <li key={entry.id} className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                {entry.previousStatus === entry.newStatus ? (
                  <StatusBadge
                    label={tOrders(`status.${entry.newStatus}`)}
                    tone={mapOrderStatusTone(entry.newStatus)}
                    showDot={false}
                  />
                ) : (
                  <>
                    <StatusBadge
                      label={tOrders(`status.${entry.previousStatus}`)}
                      tone={mapOrderStatusTone(entry.previousStatus)}
                      showDot={false}
                    />
                    <ArrowRight
                      aria-hidden="true"
                      className="size-3.5 text-muted-foreground"
                    />
                    <StatusBadge
                      label={tOrders(`status.${entry.newStatus}`)}
                      tone={mapOrderStatusTone(entry.newStatus)}
                      showDot={false}
                    />
                  </>
                )}
                <span className="text-xs text-muted-foreground">
                  {tOrders("detail.changedBy", { actor: actorLabel })}
                </span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {formatTimestamp(entry.createdAt, locale)}
                </span>
              </div>
              {entry.reason ? (
                <p className="text-xs text-foreground">
                  {tOrders("detail.reasonLine", {
                    reason:
                      formatOrderHistoryReason(
                        entry.reason,
                        (key, values) => tReasons(key, values),
                        (statusKey) => tOrders(`status.${statusKey}`),
                      ) ?? entry.reason,
                  })}
                </p>
              ) : null}
              <details className="text-muted-foreground">
                <summary className="cursor-pointer text-xs">
                  {tOrders("detail.technicalDetails")}
                </summary>
                <div className="mt-1 space-y-0.5 pl-2 text-xs">
                  <p className="break-all font-mono">
                    {tOrders("detail.actorLine", {
                      actorType: entry.actorType,
                      actorId: entry.actorId,
                    })}
                  </p>
                  {entry.correlationId ? (
                    <p className="break-all font-mono">
                      {tOrders("detail.correlationLine", {
                        correlationId: entry.correlationId,
                      })}
                    </p>
                  ) : null}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
