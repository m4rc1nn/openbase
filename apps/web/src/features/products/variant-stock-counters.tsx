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
    <div
      className={cn(
        "grid grid-cols-1 gap-2 min-[400px]:grid-cols-3 sm:gap-3",
        className,
      )}
    >
      <div className="min-w-0 rounded-lg border bg-muted/20 p-2 text-center sm:p-3">
        <div className="break-words text-[11px] leading-tight text-muted-foreground sm:text-xs">
          {tProducts("columns.onHand")}
        </div>
        <div className="mt-0.5 text-lg font-semibold tabular-nums sm:text-xl">
          {variant.totalOnHand}
        </div>
      </div>
      <div className="min-w-0 rounded-lg border bg-muted/20 p-2 text-center sm:p-3">
        <div className="break-words text-[11px] leading-tight text-muted-foreground sm:text-xs">
          {tProducts("columns.reserved")}
        </div>
        <div className="mt-0.5 text-lg font-semibold tabular-nums sm:text-xl">
          {variant.totalReserved}
        </div>
      </div>
      <div className="min-w-0 rounded-lg border bg-muted/20 p-2 text-center sm:p-3">
        <div className="break-words text-[11px] leading-tight text-muted-foreground sm:text-xs">
          {tProducts("columns.sellable")}
        </div>
        <div
          className={cn(
            "mt-0.5 text-lg font-semibold tabular-nums sm:text-xl",
            variant.totalSellable <= 0 && "text-destructive",
          )}
        >
          {variant.totalSellable}
        </div>
      </div>
    </div>
  );
}
