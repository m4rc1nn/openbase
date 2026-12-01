"use client";

import type { ProductVariant } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export interface VariantStockCountersProps {
  readonly variant: Pick<
    ProductVariant,
    "totalOnHand" | "totalReserved" | "totalSellable"
  >;
  readonly className?: string;
}

export function VariantStockCounters({
  variant,
  className,
}: VariantStockCountersProps) {
  const tProducts = useTranslations("products");

  return (
    <div className={cn("grid grid-cols-3 gap-3", className)}>
      <div className="rounded-lg border bg-muted/20 p-3 text-center">
        <div className="text-xs text-muted-foreground">
          {tProducts("columns.onHand")}
        </div>
        <div className="mt-0.5 text-xl font-semibold tabular-nums">
          {variant.totalOnHand}
        </div>
      </div>
      <div className="rounded-lg border bg-muted/20 p-3 text-center">
        <div className="text-xs text-muted-foreground">
          {tProducts("columns.reserved")}
        </div>
        <div className="mt-0.5 text-xl font-semibold tabular-nums">
          {variant.totalReserved}
        </div>
      </div>
      <div className="rounded-lg border bg-muted/20 p-3 text-center">
        <div className="text-xs text-muted-foreground">
          {tProducts("columns.sellable")}
        </div>
        <div
          className={cn(
            "mt-0.5 text-xl font-semibold tabular-nums",
            variant.totalSellable <= 0 && "text-destructive",
          )}
        >
          {variant.totalSellable}
        </div>
      </div>
    </div>
  );
}
