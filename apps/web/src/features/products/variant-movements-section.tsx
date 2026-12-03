"use client";

import { useTranslations } from "next-intl";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { useInfiniteInventoryMovements } from "@/features/inventory/use-inventory-queries";
import { ProductMovementsTable } from "./product-movements-table";

export interface VariantMovementsSectionProps {
  readonly variantId: string;
  readonly limit?: number;
}

export function VariantMovementsSection({
  variantId,
  limit = 15,
}: VariantMovementsSectionProps) {
  const t = useTranslations("products.detail");
  const movementsQuery = useInfiniteInventoryMovements({
    variantId,
    limit,
  });

  const movements = movementsQuery.data?.pages.flatMap((p) => p.data) ?? [];

  if (movementsQuery.isLoading) {
    return <QueryLoadingCard loadingLabel={t("movementHistory")} rows={3} />;
  }

  if (movements.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("noMovements")}</p>;
  }

  return <ProductMovementsTable movements={movements} />;
}
