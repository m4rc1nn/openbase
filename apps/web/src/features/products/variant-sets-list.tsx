"use client";

import Link from "next/link";
import type { ProductVariant } from "@openbase/contracts";
import { ArrowUpRight, Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface VariantSetsListProps {
  readonly variant: ProductVariant;
  readonly isLoading?: boolean;
}

export function VariantSetsList({
  variant,
  isLoading = false,
}: VariantSetsListProps) {
  const t = useTranslations("products.setsTab");
  const tProducts = useTranslations("products");
  const sets = variant.usedInBundles ?? [];

  if (isLoading) {
    return <QueryLoadingCard loadingLabel={t("heading")} rows={2} />;
  }

  if (sets.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 p-4 text-xs">
        <div className="flex items-center gap-2.5 text-muted-foreground">
          <Layers aria-hidden="true" className="size-4 shrink-0" />
          <span>{t("empty")}</span>
        </div>
        <Link
          href="/sets"
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          <span>{t("goToSets")}</span>
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t("stockHint")}</p>

      <ul className="space-y-2">
        {sets.map((bundle) => {
          const safeSellable = Math.max(0, variant.totalSellable);
          const supportedSets = Math.floor(
            safeSellable / Math.max(1, bundle.quantity),
          );

          return (
            <li
              key={bundle.variantId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm"
            >
              <div className="flex min-w-[220px] flex-1 items-center gap-3">
                <EntityThumbnail
                  src={bundle.imageUrl}
                  alt={bundle.productName}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Link
                      href={`/sets/${encodeURIComponent(bundle.productId)}`}
                      title={bundle.productName}
                      className="truncate text-sm font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {bundle.productName}
                    </Link>
                    <StatusBadge
                      label={tProducts(`status.${bundle.status}`)}
                      tone={mapProductStatusTone(bundle.status)}
                    />
                  </div>
                  <div
                    translate="no"
                    className="truncate font-mono text-xs text-muted-foreground"
                  >
                    {bundle.sku}
                  </div>
                </div>
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                <Badge variant="outline" className="whitespace-nowrap">
                  {t("qtyPerSet", { count: bundle.quantity })}
                </Badge>

                <Badge
                  variant={supportedSets <= 0 ? "destructive" : "secondary"}
                  className="whitespace-nowrap"
                >
                  {supportedSets <= 0
                    ? t("supportsZeroSets")
                    : t("supportsSets", { count: supportedSets })}
                </Badge>

                <Link
                  href={`/sets/${encodeURIComponent(bundle.productId)}`}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "whitespace-nowrap",
                  )}
                >
                  <span>{t("editSet")}</span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
