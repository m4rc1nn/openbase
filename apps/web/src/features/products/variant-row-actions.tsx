"use client";

import type { ProductVariant } from "@openbase/contracts";
import { Copy, Link2, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableRowActions } from "@/components/data-table";

export interface VariantRowActionsProps {
  readonly variant: ProductVariant;
  readonly isLastVariant: boolean;
  readonly onAdjustStock: (variant: ProductVariant) => void;
  readonly onConnectOffer: (variant: ProductVariant) => void;
  readonly productId: string;
  readonly onDuplicateVariant?: (variant: ProductVariant) => void;
  readonly onDeleteVariant: (variant: ProductVariant) => void;
}

export function VariantRowActions({
  variant,
  isLastVariant,
  onAdjustStock,
  onConnectOffer,
  productId,
  onDuplicateVariant,
  onDeleteVariant,
}: VariantRowActionsProps) {
  const t = useTranslations("products.detail");
  const tExpanded = useTranslations("products.expandedRow");
  const tTable = useTranslations("dataTable");
  const tBundles = useTranslations("bundles");
  const deleteDisabledReason = isLastVariant
    ? tExpanded("cannotDeleteLastVariant")
    : variant.totalReserved > 0
      ? tExpanded("cannotDeleteReservedVariant")
      : variant.listingsCount > 0
        ? tExpanded("cannotDeleteLinkedVariant")
        : variant.usedInBundlesCount > 0
          ? tBundles("cannotDeleteUsedInSet", {
              count: variant.usedInBundlesCount,
            })
          : undefined;

  return (
    <DataTableRowActions
      ariaLabel={tTable("rowActionsLabel", { label: variant.sku })}
      primaryAction={{
        id: "adjust-stock",
        label: t("adjustStock"),
        ariaLabel: tExpanded("adjustStockAria", { sku: variant.sku }),
        showLabel: true,
        icon: <SlidersHorizontal aria-hidden="true" className="size-4" />,
        onSelect: () => onAdjustStock(variant),
      }}
      secondaryAction={{
        id: "edit-variant",
        label: t("editVariantHeading"),
        ariaLabel: t("editVariantButton", { sku: variant.sku }),
        icon: <Pencil aria-hidden="true" className="size-4" />,
        href: `/products/${encodeURIComponent(productId)}?variantId=${encodeURIComponent(variant.id)}`,
      }}
      groups={[
        {
          id: "standard",
          items: [
            ...(onDuplicateVariant
              ? [
                  {
                    id: "duplicate-variant",
                    label: tExpanded("duplicateVariant"),
                    icon: <Copy aria-hidden="true" className="size-4" />,
                    onSelect: () => onDuplicateVariant(variant),
                  },
                ]
              : []),
            {
              id: "connect-offer",
              label: tExpanded("connectOffer"),
              ariaLabel: tExpanded("connectOfferAria", { sku: variant.sku }),
              icon: <Link2 aria-hidden="true" className="size-4" />,
              onSelect: () => onConnectOffer(variant),
            },
          ],
        },
        {
          id: "destructive",
          items: [
            {
              id: "delete-variant",
              label: tExpanded("deleteVariant"),
              ariaLabel: tExpanded("deleteVariantAria", { sku: variant.sku }),
              icon: <Trash2 aria-hidden="true" className="size-4" />,
              variant: "destructive",
              disabled: Boolean(deleteDisabledReason),
              disabledReason: deleteDisabledReason,
              onSelect: () => onDeleteVariant(variant),
            },
          ],
        },
      ]}
    />
  );
}
