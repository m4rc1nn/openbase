"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Button } from "@/components/ui/button";
import { useInfiniteInventoryMovements } from "./use-inventory-queries";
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
  const tCommon = useTranslations("common");
  const movementsQuery = useInfiniteInventoryMovements({
    variantId,
    limit,
  });

  const movements = movementsQuery.data?.pages.flatMap((p) => p.data) ?? [];

  if (movementsQuery.isLoading) {
    return <QueryLoadingCard loadingLabel={t("movementHistory")} rows={3} />;
  }

  if (movementsQuery.isError) {
    return (
      <ProblemAlert
        error={movementsQuery.error}
        operationKind="read"
        showIcon
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void movementsQuery.refetch()}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            <span>{tCommon("retry")}</span>
          </Button>
        }
      />
    );
  }

  if (movements.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("noMovements")}</p>;
  }

  return <ProductMovementsTable movements={movements} />;
}
