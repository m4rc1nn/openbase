"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ProductStatus, type ProductSummary } from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTableRowActions,
  type RowActionGroup,
} from "@/components/data-table";
import { prefetchProductDetail } from "@/lib/prefetch";
import { getDeleteProductDisabledReason } from "./product-delete-dialogs";

export interface ProductRowActionCallbacks {
  readonly onAddVariant?: (product: ProductSummary) => void;
  readonly onDuplicateProduct?: (product: ProductSummary) => void;
  readonly onToggleArchiveProduct?: (product: ProductSummary) => void;
  readonly onDeleteProduct?: (product: ProductSummary) => void;
}

export function useProductRowActionGroups(
  product: ProductSummary,
  callbacks: ProductRowActionCallbacks,
): readonly RowActionGroup[] {
  const t = useTranslations("products");
  const tExpanded = useTranslations("products.expandedRow");
  const isArchived = product.status === ProductStatus.ARCHIVED;
  const deleteDisabledReason = getDeleteProductDisabledReason(product, t);
  const hasVariants = product.variants.length > 0;

  return [
    {
      id: "catalog",
      items: [
        ...(callbacks.onAddVariant
          ? [
              {
                id: "add-variant",
                label: tExpanded("addVariant"),
                icon: <Plus aria-hidden="true" className="size-4" />,
                onSelect: () => callbacks.onAddVariant?.(product),
              },
            ]
          : []),
        ...(callbacks.onDuplicateProduct
          ? [
              {
                id: "duplicate",
                label: t("actions.duplicate"),
                icon: <Copy aria-hidden="true" className="size-4" />,
                disabled: !hasVariants,
                disabledReason: !hasVariants
                  ? t("actions.cannotDuplicateEmptyProduct")
                  : undefined,
                onSelect: () => callbacks.onDuplicateProduct?.(product),
              },
            ]
          : []),
        ...(callbacks.onToggleArchiveProduct
          ? [
              {
                id: "toggle-archive",
                label: isArchived ? t("actions.restore") : t("actions.archive"),
                icon: isArchived ? (
                  <ArchiveRestore aria-hidden="true" className="size-4" />
                ) : (
                  <Archive aria-hidden="true" className="size-4" />
                ),
                onSelect: () => callbacks.onToggleArchiveProduct?.(product),
              },
            ]
          : []),
      ],
    },
    ...(callbacks.onDeleteProduct
      ? [
          {
            id: "destructive",
            items: [
              {
                id: "delete",
                label: t("actions.delete"),
                icon: <Trash2 aria-hidden="true" className="size-4" />,
                variant: "destructive" as const,
                disabled: Boolean(deleteDisabledReason),
                disabledReason: deleteDisabledReason,
                onSelect: () => callbacks.onDeleteProduct?.(product),
              },
            ],
          },
        ]
      : []),
  ];
}

export interface ProductRowActionsProps extends ProductRowActionCallbacks {
  readonly product: ProductSummary;
}

export function ProductRowActions({
  product,
  ...callbacks
}: ProductRowActionsProps) {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const queryClient = useQueryClient();
  const groups = useProductRowActionGroups(product, callbacks);

  return (
    <DataTableRowActions
      ariaLabel={tTable("rowActionsLabel", { label: product.name })}
      groups={groups}
      primaryAction={{
        id: "edit",
        label: t("table.detailsTooltip"),
        ariaLabel: t("table.openDetails", { name: product.name }),
        icon: <Pencil aria-hidden="true" className="size-4" />,
        href: `/products/${encodeURIComponent(product.id)}`,
        onPrefetch: () => prefetchProductDetail(queryClient, product.id),
      }}
    />
  );
}
