"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProductSummary } from "@openbase/contracts";
import { History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listInventoryMovements } from "@/lib/api/inventory";
import { formatMoney } from "@/lib/formatters";
import { queryKeys } from "@/lib/query-keys";
import { ProductMovementsTable } from "./product-movements-table";

export interface ProductExpandedRowProps {
  readonly product: ProductSummary;
  readonly onAdjustStock: (product: ProductSummary, variantId?: string) => void;
}

export function ProductExpandedRow({
  product,
  onAdjustStock,
}: ProductExpandedRowProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const locale = useLocale();

  const [showMovements, setShowMovements] = useState(false);
  const [historyVariantId, setHistoryVariantId] = useState("");
  const effectiveHistoryVariantId =
    historyVariantId || (product.variants[0]?.id ?? "");

  const movementsQuery = useQuery({
    queryKey: [
      ...queryKeys.inventory.all(),
      "product-row-movements",
      effectiveHistoryVariantId,
    ],
    queryFn: ({ signal }) =>
      listInventoryMovements(
        { variantId: effectiveHistoryVariantId, limit: 15 },
        signal,
      ),
    enabled: Boolean(showMovements && effectiveHistoryVariantId),
  });

  const movements = movementsQuery.data?.data ?? [];

  return (
    <div className="space-y-4 border-t bg-muted/20 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-muted-foreground">
          {t("variants")} ({product.variants.length})
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {product.variants.length > 0 ? (
            <Button
              type="button"
              variant={showMovements ? "secondary" : "outline"}
              size="xs"
              onClick={() => setShowMovements((prev) => !prev)}
            >
              <History aria-hidden="true" className="size-3.5" />
              <span>
                {showMovements
                  ? t("hideMovementHistory")
                  : t("movementHistory")}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-2.5 md:grid-cols-2">
        {product.variants.map((variant) => (
          <div
            key={variant.id}
            className="rounded-lg border bg-card p-3 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {variant.name}
                </div>
                <div
                  translate="no"
                  className="font-mono text-[11px] text-muted-foreground"
                >
                  SKU: {variant.sku}
                  {variant.ean ? ` · EAN: ${variant.ean}` : ""}
                </div>
              </div>
              <div className="shrink-0 font-semibold tabular-nums">
                {formatMoney(variant.priceGross, variant.currency, locale)}
              </div>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-2 text-muted-foreground">
              <div>
                {tProducts("columns.onHand")}:{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {variant.totalOnHand}
                </span>
              </div>
              <div>
                {tProducts("columns.reserved")}:{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {variant.totalReserved}
                </span>
              </div>
              <div>
                {tProducts("columns.sellable")}:{" "}
                <span className="font-semibold text-foreground tabular-nums">
                  {variant.totalSellable}
                </span>
              </div>
            </div>

            <div className="mt-2 flex items-center justify-end border-t pt-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => onAdjustStock(product, variant.id)}
              >
                {t("adjustStock")}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {showMovements ? (
        <div className="space-y-2 border-t pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              {t("movementHistory")}
            </span>
            {product.variants.length > 1 ? (
              <Select
                value={effectiveHistoryVariantId}
                onValueChange={(val) => setHistoryVariantId(val ?? "")}
              >
                <SelectTrigger className="h-7 w-44 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {product.variants.map((variant) => (
                    <SelectItem key={variant.id} value={variant.id}>
                      {variant.sku}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>

          {movementsQuery.isLoading ? (
            <QueryLoadingCard loadingLabel={t("movementHistory")} />
          ) : movements.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("noMovements")}</p>
          ) : (
            <ProductMovementsTable movements={movements} />
          )}
        </div>
      ) : null}
    </div>
  );
}
