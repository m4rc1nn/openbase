"use client";

import type { OrderStatusHistoryEntry } from "@openbase/contracts";
import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { formatTimestamp } from "@/lib/formatters";

export interface OrderHistoryTimelineProps {
  readonly statusHistory: readonly OrderStatusHistoryEntry[];
}

export function OrderHistoryTimeline({
  statusHistory,
}: OrderHistoryTimelineProps) {
  const tOrders = useTranslations("orders");
  const locale = useLocale();

  if (statusHistory.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
        {tOrders("detail.noHistory")}
      </p>
    );
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <ol className="space-y-3 border-l border-border pl-4">
        {statusHistory.map((entry) => (
          <li key={entry.id} className="space-y-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                label={tOrders(`status.${entry.previousStatus}`)}
                tone={mapOrderStatusTone(entry.previousStatus)}
                showDot={false}
              />
              <ArrowRight
                aria-hidden="true"
                className="size-3 text-muted-foreground"
              />
              <StatusBadge
                label={tOrders(`status.${entry.newStatus}`)}
                tone={mapOrderStatusTone(entry.newStatus)}
                showDot={false}
              />
              <span className="ml-auto text-muted-foreground tabular-nums">
                {formatTimestamp(entry.createdAt, locale)}
              </span>
            </div>
            {entry.reason ? (
              <p className="text-foreground">
                {tOrders("detail.reasonLine", { reason: entry.reason })}
              </p>
            ) : null}
            <details className="text-muted-foreground">
              <summary className="cursor-pointer text-[11px]">
                {entry.actorType}
              </summary>
              <div className="mt-1 space-y-0.5 pl-2">
                <p>
                  {tOrders("detail.actorLine", {
                    actorType: entry.actorType,
                    actorId: entry.actorId,
                  })}
                </p>
                {entry.correlationId ? (
                  <p className="font-mono">
                    {tOrders("detail.correlationLine", {
                      correlationId: entry.correlationId,
                    })}
                  </p>
                ) : null}
              </div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}
