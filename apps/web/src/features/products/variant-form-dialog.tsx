"use client";

import type { ProductVariant } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/openbase/toast-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useCreateVariantMutation,
  useUpdateVariantMutation,
} from "./use-products-queries";
import {
  VariantFormFields,
  type VariantFormValues,
} from "./variant-form-fields";

export interface VariantFormDialogProps {
  readonly open: boolean;
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant: ProductVariant | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}

function VariantFormDialogBody({
  productId,
  productName,
  productImageUrl,
  variant,
  onClose,
  onSaved,
}: {
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant: ProductVariant | null;
  readonly onClose: () => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}) {
  const t = useTranslations("products.variantForm");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const toast = useToast();

  const isEdit = variant !== null;
  const createMutation = useCreateVariantMutation(productId);
  const updateMutation = useUpdateVariantMutation(productId);
  const activeMutation = isEdit ? updateMutation : createMutation;

  const handleSubmit = async (values: VariantFormValues) => {
    if (isEdit && variant) {
      const updated = await updateMutation.mutateAsync({
        variantId: variant.id,
        payload: values.updatePayload,
      });
      toast.success(tProducts("toasts.variantUpdatedTitle"));
      onSaved?.(updated);
      onClose();
      return;
    }

    const created = await createMutation.mutateAsync(values.createPayload);
    toast.success(tProducts("toasts.variantCreatedTitle"));
    onSaved?.(created);
    onClose();
  };

  return (
    <div className="max-h-[82vh] space-y-4 overflow-y-auto overscroll-contain pr-1">
      <DialogHeader>
        <DialogTitle>{isEdit ? t("editTitle") : t("createTitle")}</DialogTitle>
        <DialogDescription>
          {isEdit
            ? t("editDescription", { productName, sku: variant?.sku ?? "" })
            : t("createDescription", { productName })}
        </DialogDescription>
      </DialogHeader>

      <VariantFormFields
        key={variant?.id ?? "new"}
        mode={isEdit ? "edit" : "create"}
        productName={productName}
        productImageUrl={productImageUrl}
        variant={variant}
        isPending={activeMutation.isPending}
        error={activeMutation.error}
        idPrefix="variant-dialog"
        submitLabel={isEdit ? tProducts("detail.save") : t("createSubmit")}
        pendingLabel={isEdit ? tProducts("detail.saving") : t("creating")}
        cancelLabel={tCommon("cancel")}
        onCancel={onClose}
        onSubmit={handleSubmit}
      />
    </div>
  );
}

export function VariantFormDialog({
  open,
  productId,
  productName,
  productImageUrl,
  variant,
  onOpenChange,
  onSaved,
}: VariantFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open ? (
          <VariantFormDialogBody
            key={variant?.id ?? "new"}
            productId={productId}
            productName={productName}
            productImageUrl={productImageUrl}
            variant={variant}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
