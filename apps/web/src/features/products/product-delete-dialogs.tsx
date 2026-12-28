"use client";

import { useState } from "react";
import type { ProductSummary, ProductVariant } from "@openbase/contracts";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { Checkbox } from "@/components/ui/checkbox";

export function getDeleteVariantDisabledReason(
  variant: Pick<ProductVariant, "totalReserved" | "usedInBundlesCount">,
  tExpanded: (key: "cannotDeleteReservedVariant") => string,
  tBundles: (key: "cannotDeleteUsedInSet", values: { count: number }) => string,
): string | undefined {
  if (variant.totalReserved > 0) {
    return tExpanded("cannotDeleteReservedVariant");
  }
  if (variant.usedInBundlesCount > 0) {
    return tBundles("cannotDeleteUsedInSet", {
      count: variant.usedInBundlesCount,
    });
  }
  return undefined;
}

export function getDeleteProductDisabledReason(
  product: Pick<ProductSummary, "variants">,
  tProducts: (
    key:
      | "actions.cannotDeleteReservedProduct"
      | "actions.cannotDeleteUsedInSetProduct",
  ) => string,
): string | undefined {
  if (product.variants.some((v) => v.totalReserved > 0)) {
    return tProducts("actions.cannotDeleteReservedProduct");
  }
  if (product.variants.some((v) => v.usedInBundlesCount > 0)) {
    return tProducts("actions.cannotDeleteUsedInSetProduct");
  }
  return undefined;
}

export interface DeleteProductConfirmDialogProps {
  readonly product: ProductSummary | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (options: { readonly unlinkListings: boolean }) => void;
}

export function DeleteProductConfirmDialog({
  product,
  isPending,
  error,
  onOpenChange,
  onConfirm,
}: DeleteProductConfirmDialogProps) {
  const t = useTranslations("products");
  const [ackProductId, setAckProductId] = useState<string | null>(null);

  const variantsCount = product?.variants.length ?? 0;
  const linkedOffersCount =
    product?.variants.reduce((sum, v) => sum + v.listingsCount, 0) ?? 0;
  const requiresAck = linkedOffersCount > 0;
  const acknowledged = Boolean(
    product && (!requiresAck || ackProductId === product.id),
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setAckProductId(null);
    }
    onOpenChange(nextOpen);
  };

  return (
    <ConfirmActionDialog
      open={Boolean(product)}
      title={t("deleteConfirm.title")}
      description={t("deleteConfirm.description", {
        name: product?.name ?? "",
      })}
      confirmLabel={t("deleteConfirm.confirm")}
      pendingLabel={t("deleteConfirm.pending")}
      errorTitle={t("deleteConfirm.errorTitle")}
      isPending={isPending}
      confirmDisabled={!acknowledged}
      error={error}
      onOpenChange={handleOpenChange}
      onConfirm={() => {
        if (!product || !acknowledged) return;
        onConfirm({ unlinkListings: linkedOffersCount > 0 });
      }}
    >
      {variantsCount > 0 || linkedOffersCount > 0 ? (
        <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <div className="space-y-1">
              {variantsCount > 0 ? (
                <p>
                  {t("deleteConfirm.variantsWarning", { count: variantsCount })}
                </p>
              ) : null}
              {linkedOffersCount > 0 ? (
                <p>
                  {t("deleteConfirm.offersWarning", {
                    count: linkedOffersCount,
                  })}
                </p>
              ) : null}
            </div>
          </div>

          {requiresAck && product ? (
            <label className="flex cursor-pointer items-start gap-2 pt-1 font-medium text-foreground">
              <Checkbox
                checked={acknowledged}
                disabled={isPending}
                onCheckedChange={(checked) =>
                  setAckProductId(checked === true ? product.id : null)
                }
              />
              <span>
                {t("deleteConfirm.acknowledgeOffers", {
                  count: linkedOffersCount,
                })}
              </span>
            </label>
          ) : null}
        </div>
      ) : null}
    </ConfirmActionDialog>
  );
}

export interface DeleteVariantConfirmDialogProps {
  readonly variant: ProductVariant | null;
  readonly isLastVariant?: boolean;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (options: { readonly unlinkListings: boolean }) => void;
}

export function DeleteVariantConfirmDialog({
  variant,
  isLastVariant = false,
  isPending,
  error,
  onOpenChange,
  onConfirm,
}: DeleteVariantConfirmDialogProps) {
  const t = useTranslations("products");
  const [ackVariantId, setAckVariantId] = useState<string | null>(null);

  const linkedOffersCount = variant?.listingsCount ?? 0;
  const requiresAck = linkedOffersCount > 0;
  const acknowledged = Boolean(
    variant && (!requiresAck || ackVariantId === variant.id),
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setAckVariantId(null);
    }
    onOpenChange(nextOpen);
  };

  return (
    <ConfirmActionDialog
      open={Boolean(variant)}
      title={t("deleteVariantConfirm.title")}
      description={t("deleteVariantConfirm.description", {
        name: variant?.name ?? "",
        sku: variant?.sku ?? "",
      })}
      confirmLabel={t("deleteVariantConfirm.confirm")}
      pendingLabel={t("deleteVariantConfirm.pending")}
      errorTitle={t("deleteVariantConfirm.errorTitle")}
      isPending={isPending}
      confirmDisabled={!acknowledged}
      error={error}
      onOpenChange={handleOpenChange}
      onConfirm={() => {
        if (!variant || !acknowledged) return;
        onConfirm({ unlinkListings: linkedOffersCount > 0 });
      }}
    >
      {isLastVariant || linkedOffersCount > 0 ? (
        <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <div className="space-y-1">
              {isLastVariant ? (
                <p>{t("deleteVariantConfirm.lastVariantWarning")}</p>
              ) : null}
              {linkedOffersCount > 0 ? (
                <p>
                  {t("deleteVariantConfirm.offersWarning", {
                    count: linkedOffersCount,
                  })}
                </p>
              ) : null}
            </div>
          </div>

          {requiresAck && variant ? (
            <label className="flex cursor-pointer items-start gap-2 pt-1 font-medium text-foreground">
              <Checkbox
                checked={acknowledged}
                disabled={isPending}
                onCheckedChange={(checked) =>
                  setAckVariantId(checked === true ? variant.id : null)
                }
              />
              <span>
                {t("deleteVariantConfirm.acknowledgeOffers", {
                  count: linkedOffersCount,
                })}
              </span>
            </label>
          ) : null}
        </div>
      ) : null}
    </ConfirmActionDialog>
  );
}
