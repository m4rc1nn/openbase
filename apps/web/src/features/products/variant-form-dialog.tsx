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
import { useCreateVariantMutation } from "./use-products-queries";
import {
  VariantFormFields,
  type VariantFormValues,
} from "./variant-form-fields";

export interface VariantFormDialogProps {
  readonly open: boolean;
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}

function VariantFormDialogBody({
  productId,
  productName,
  productImageUrl,
  onClose,
  onSaved,
}: {
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly onClose: () => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}) {
  const t = useTranslations("products.variantForm");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const toast = useToast();

  const createMutation = useCreateVariantMutation(productId);

  const handleSubmit = async (values: VariantFormValues) => {
    const created = await createMutation.mutateAsync(values.createPayload);
    toast.success(tProducts("toasts.variantCreatedTitle"));
    onSaved?.(created);
    onClose();
  };

  return (
    <div className="max-h-[82vh] space-y-4 overflow-y-auto overscroll-contain pr-1">
      <DialogHeader>
        <DialogTitle>{t("createTitle")}</DialogTitle>
        <DialogDescription>
          {t("createDescription", { productName })}
        </DialogDescription>
      </DialogHeader>

      <VariantFormFields
        mode="create"
        productName={productName}
        productImageUrl={productImageUrl}
        variant={null}
        isPending={createMutation.isPending}
        error={createMutation.error}
        idPrefix="variant-dialog"
        submitLabel={t("createSubmit")}
        pendingLabel={t("creating")}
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
  onOpenChange,
  onSaved,
}: VariantFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open ? (
          <VariantFormDialogBody
            productId={productId}
            productName={productName}
            productImageUrl={productImageUrl}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
