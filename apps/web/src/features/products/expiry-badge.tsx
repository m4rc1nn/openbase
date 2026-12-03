"use client";

import { AlertTriangle, CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { classifyExpiryDate, formatIsoCalendarDate } from "./expiry";

export interface ExpiryBadgeProps {
  readonly expiresAt: string | null | undefined;
  readonly quantity?: number;
  readonly onlyWhenUrgent?: boolean;
  readonly className?: string;
}

export function ExpiryBadge({
  expiresAt,
  quantity,
  onlyWhenUrgent = false,
  className,
}: ExpiryBadgeProps) {
  const t = useTranslations("products.expiry");
  const locale = useLocale();

  const status = classifyExpiryDate(expiresAt);
  if (!expiresAt || !status) {
    return null;
  }
  if (onlyWhenUrgent && status === "ok") {
    return null;
  }

  const formattedDate = formatIsoCalendarDate(expiresAt, locale);
  const label =
    status === "expired"
      ? t("expiredBadge", { date: formattedDate })
      : t("expiresBadge", { date: formattedDate });

  return (
    <Badge
      variant={status === "expired" ? "destructive" : "outline"}
      className={cn(
        "gap-1 px-1.5 py-0 text-[11px] font-medium tabular-nums",
        status === "near" &&
          "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-300",
        status === "ok" && "text-muted-foreground",
        className,
      )}
    >
      {status === "expired" || status === "near" ? (
        <AlertTriangle aria-hidden="true" className="size-3 shrink-0" />
      ) : (
        <CalendarClock aria-hidden="true" className="size-3 shrink-0" />
      )}
      <span>{label}</span>
      {quantity !== undefined && quantity > 0 ? (
        <span className="opacity-80">
          ({t("quantityShort", { count: quantity })})
        </span>
      ) : null}
    </Badge>
  );
}
