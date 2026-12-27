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
  readonly duplicateSource?: ProductVariant | null;
  readonly existingSkus?: readonly string[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}

function VariantFormDialogBody({
  productId,
  productName,
  productImageUrl,
  duplicateSource = null,
  existingSkus = [],
  onClose,
  onSaved,
}: {
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly duplicateSource?: ProductVariant | null;
  readonly existingSkus?: readonly string[];
  readonly onClose: () => void;
  readonly onSaved?: (variant: ProductVariant) => void;
}) {
  const t = useTranslations("products.variantForm");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const toast = useToast();

  const createMutation = useCreateVariantMutation(productId);
  const isDuplicate = Boolean(duplicateSource);

  const handleSubmit = async (values: VariantFormValues) => {
    const created = await createMutation.mutateAsync(values.createPayload);
    toast.success(tProducts("toasts.variantCreatedTitle"));
    onSaved?.(created);
    onClose();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <DialogHeader>
        <DialogTitle>
          {isDuplicate ? t("duplicateTitle") : t("createTitle")}
        </DialogTitle>
        <DialogDescription>
          {isDuplicate && duplicateSource
            ? t("duplicateDescription", {
                productName,
                variantName: duplicateSource.name,
              })
            : t("createDescription", { productName })}
        </DialogDescription>
      </DialogHeader>

      <VariantFormFields
        key={duplicateSource?.id ?? "new-variant"}
        mode="create"
        productName={productName}
        productImageUrl={productImageUrl}
        variant={null}
        duplicateSource={duplicateSource}
        existingSkus={existingSkus}
        isPending={createMutation.isPending}
        error={createMutation.error}
        idPrefix="variant-dialog"
        submitLabel={isDuplicate ? t("duplicateSubmit") : t("createSubmit")}
        pendingLabel={t("creating")}
        cancelLabel={tCommon("cancel")}
        stickyDialogLayout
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
  duplicateSource = null,
  existingSkus = [],
  onOpenChange,
  onSaved,
}: VariantFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent layout="sticky" className="sm:max-w-2xl">
        {open ? (
          <VariantFormDialogBody
            productId={productId}
            productName={productName}
            productImageUrl={productImageUrl}
            duplicateSource={duplicateSource}
            existingSkus={existingSkus}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
