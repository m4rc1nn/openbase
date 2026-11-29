"use client";

import { useState } from "react";
import Link from "next/link";
import type { ProductSummary } from "@openbase/contracts";
import { History, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useInfiniteInventoryMovements,
  useInventoryReservations,
} from "@/features/inventory/use-inventory-queries";
import { ProductMovementsTable } from "./product-movements-table";
import { ProductStockAdjustmentDialog } from "./product-stock-adjustment-dialog";

export interface ProductStockCardProps {
  readonly product: ProductSummary;
}

export function ProductStockCard({ product }: ProductStockCardProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");

  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);

  const activeVariantId = selectedVariantId || (product.variants[0]?.id ?? "");
  const activeVariant =
    product.variants.find((v) => v.id === activeVariantId) ??
    product.variants[0];

  const reservationsQuery = useInventoryReservations(
    { variantId: activeVariantId, status: "ACTIVE", limit: 20 },
    Boolean(activeVariantId),
  );
  const movementsQuery = useInfiniteInventoryMovements({
    variantId: activeVariantId || undefined,
    limit: 10,
  });

  if (!activeVariant) {
    return null;
  }

  const reservations = reservationsQuery.data?.data ?? [];
  const movements = movementsQuery.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">{t("stockHeading")}</CardTitle>
            <Badge variant="outline" className="font-mono text-[11px]">
              MAIN
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {product.variants.length > 1 ? (
              <Select
                value={activeVariantId}
                onValueChange={(val) => setSelectedVariantId(val ?? "")}
              >
                <SelectTrigger className="h-8 w-48 text-xs">
                  <SelectValue>{activeVariant.sku}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {product.variants.map((variant) => (
                    <SelectItem key={variant.id} value={variant.id}>
                      {variant.sku} — {variant.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAdjustOpen(true)}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" />
              <span>{t("adjustStock")}</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border bg-muted/20 p-3 text-center">
              <div className="text-xs text-muted-foreground">
                {tProducts("columns.onHand")}
              </div>
              <div className="mt-0.5 text-xl font-semibold tabular-nums">
                {activeVariant.totalOnHand}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/20 p-3 text-center">
              <div className="text-xs text-muted-foreground">
                {tProducts("columns.reserved")}
              </div>
              <div className="mt-0.5 text-xl font-semibold tabular-nums">
                {activeVariant.totalReserved}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/20 p-3 text-center">
              <div className="text-xs text-muted-foreground">
                {tProducts("columns.sellable")}
              </div>
              <div className="mt-0.5 text-xl font-semibold tabular-nums">
                {activeVariant.totalSellable}
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>{t("orderReservations")}</span>
              <span className="tabular-nums">
                {activeVariant.totalReserved}
              </span>
            </div>
            {reservationsQuery.isLoading ? (
              <QueryLoadingCard loadingLabel={t("orderReservations")} />
            ) : reservations.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("noReservations")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {reservations.map((res) => (
                  <div
                    key={res.id}
                    className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                  >
                    <Link
                      href={`/orders?orderId=${encodeURIComponent(res.orderId)}`}
                      className="font-mono font-medium underline-offset-4 hover:underline"
                    >
                      #{res.externalOrderId ?? res.orderId.slice(0, 8)}
                    </Link>
                    <div className="flex items-center gap-2">
                      {res.orderStatus ? (
                        <Badge variant="outline">{res.orderStatus}</Badge>
                      ) : null}
                      <span className="font-semibold tabular-nums">
                        {res.quantity}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">
                {t("movementHistory")}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setShowHistory((prev) => !prev)}
              >
                <History aria-hidden="true" className="size-3.5" />
                <span>
                  {showHistory
                    ? t("hideMovementHistory")
                    : t("movementHistory")}
                </span>
              </Button>
            </div>

            {showHistory ? (
              movementsQuery.isLoading ? (
                <QueryLoadingCard loadingLabel={t("movementHistory")} />
              ) : movements.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("noMovements")}
                </p>
              ) : (
                <ProductMovementsTable movements={movements} />
              )
            ) : null}
          </div>
        </CardContent>
      </Card>

      <ProductStockAdjustmentDialog
        key={`${product.id}:${activeVariant.id}:${adjustOpen}`}
        product={adjustOpen ? product : null}
        initialVariantId={activeVariant.id}
        onClose={() => setAdjustOpen(false)}
      />
    </>
  );
}
