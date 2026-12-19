"use client";

import { Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BundleStockBottleneck } from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface BundleBadgeProps {
  readonly componentCount?: number;
  readonly className?: string;
}

export function BundleBadge({ componentCount, className }: BundleBadgeProps) {
  const t = useTranslations("bundles");
  return (
    <Badge
      variant="secondary"
      className={cn(
        "gap-1 border-violet-500/30 bg-violet-500/10 text-[11px] font-medium text-violet-800 dark:text-violet-200",
        className,
      )}
    >
      <Layers aria-hidden="true" className="size-3 shrink-0" />
      <span>
        {typeof componentCount === "number" && componentCount > 0
          ? t("badgeWithCount", { count: componentCount })
          : t("badge")}
      </span>
    </Badge>
  );
}

export interface BundleBottleneckHintProps {
  readonly bottleneck: BundleStockBottleneck | null | undefined;
  readonly className?: string;
}

export function BundleBottleneckHint({
  bottleneck,
  className,
}: BundleBottleneckHintProps) {
  const t = useTranslations("bundles");
  if (!bottleneck) {
    return null;
  }

  return (
    <span
      className={cn(
        "block truncate text-[11px] font-normal text-muted-foreground",
        bottleneck.availableSets === 0 && "text-destructive",
        className,
      )}
      title={t("limitedBy", {
        name: bottleneck.productName,
        stock: bottleneck.sellableStock,
      })}
    >
      {t("limitedBy", {
        name: bottleneck.productName,
        stock: bottleneck.sellableStock,
      })}
    </span>
  );
}
