"use client";

import type { ProductVariant } from "@openbase/contracts";
import { Link2, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface VariantRowActionsProps {
  readonly variant: ProductVariant;
  readonly isLastVariant: boolean;
  readonly onAdjustStock: (variant: ProductVariant) => void;
  readonly onConnectOffer: (variant: ProductVariant) => void;
  readonly onEditVariant: (variant: ProductVariant) => void;
  readonly onDeleteVariant: (variant: ProductVariant) => void;
}

export function VariantRowActions({
  variant,
  isLastVariant,
  onAdjustStock,
  onConnectOffer,
  onEditVariant,
  onDeleteVariant,
}: VariantRowActionsProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");

  const deleteDisabledReason = isLastVariant
    ? tExpanded("cannotDeleteLastVariant")
    : variant.totalReserved > 0
      ? tExpanded("cannotDeleteReservedVariant")
      : variant.listingsCount > 0
        ? tExpanded("cannotDeleteLinkedVariant")
        : undefined;

  return (
    <div
      data-row-interactive="true"
      className="flex shrink-0 items-center justify-end gap-1.5"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={tExpanded("adjustStockAria", { sku: variant.sku })}
              onClick={() => onAdjustStock(variant)}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" />
              <span className="hidden xl:inline">{t("adjustStock")}</span>
            </Button>
          }
        />
        <TooltipContent>{t("adjustStock")}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={tExpanded("connectOfferAria", { sku: variant.sku })}
              onClick={() => onConnectOffer(variant)}
            >
              <Link2 aria-hidden="true" className="size-3.5" />
              <span className="hidden xl:inline">
                {tExpanded("connectOffer")}
              </span>
            </Button>
          }
        />
        <TooltipContent>{tExpanded("connectOffer")}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={t("editVariantButton", { sku: variant.sku })}
              onClick={() => onEditVariant(variant)}
            >
              <Pencil aria-hidden="true" className="size-3.5" />
            </Button>
          }
        />
        <TooltipContent>{t("editVariantHeading")}</TooltipContent>
      </Tooltip>

      <Separator orientation="vertical" className="mx-0.5 h-5" />

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              disabled={Boolean(deleteDisabledReason)}
              aria-label={tExpanded("deleteVariantAria", { sku: variant.sku })}
              onClick={() => onDeleteVariant(variant)}
              className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground"
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
            </Button>
          }
        />
        <TooltipContent>
          {deleteDisabledReason ?? tExpanded("deleteVariant")}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
