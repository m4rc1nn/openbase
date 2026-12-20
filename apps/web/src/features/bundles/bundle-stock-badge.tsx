"use client";

import { Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  computeBundleSellableStock,
  type BundleStockComponentInput,
} from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface BundleAvailabilityAnalysis<
  T extends BundleStockComponentInput = BundleStockComponentInput,
> {
  readonly sellable: number;
  readonly isOutOfStock: boolean;
  readonly hasStrictBottleneck: boolean;
  readonly limitingVariantIds: ReadonlySet<string>;
  readonly bottleneck: T | null;
}

export function analyzeBundleAvailability<T extends BundleStockComponentInput>(
  components: readonly T[],
): BundleAvailabilityAnalysis<T> {
  if (components.length === 0) {
    return {
      sellable: 0,
      isOutOfStock: false,
      hasStrictBottleneck: false,
      limitingVariantIds: new Set<string>(),
      bottleneck: null,
    };
  }

  const base = computeBundleSellableStock(components);
  const perComponentSets = components.map((component) => {
    const safeStock = Math.max(0, Math.floor(component.sellableStock));
    const sets =
      component.quantity <= 0 ? 0 : Math.floor(safeStock / component.quantity);
    return { component, sets };
  });

  const minSets = base.sellable;
  let maxSets = 0;
  for (const entry of perComponentSets) {
    if (entry.sets > maxSets) {
      maxSets = entry.sets;
    }
  }

  const isOutOfStock = minSets === 0;
  const hasStrictBottleneck =
    !isOutOfStock && components.length >= 2 && minSets < maxSets;

  const limitingVariantIds = new Set<string>();
  if (isOutOfStock) {
    for (const entry of perComponentSets) {
      if (entry.sets === 0) {
        limitingVariantIds.add(entry.component.componentVariantId);
      }
    }
  } else if (hasStrictBottleneck) {
    for (const entry of perComponentSets) {
      if (entry.sets === minSets) {
        limitingVariantIds.add(entry.component.componentVariantId);
      }
    }
  }

  return {
    sellable: minSets,
    isOutOfStock,
    hasStrictBottleneck,
    limitingVariantIds,
    bottleneck: isOutOfStock || hasStrictBottleneck ? base.bottleneck : null,
  };
}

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
