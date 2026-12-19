"use client";

import { useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isApiProblemError } from "@/lib/api/errors";
import { useUpdateListingMutation } from "@/hooks/use-catalog-queries";

export interface ListingStockCapDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly productId?: string;
  readonly variantId: string;
  readonly listingId: string;
  readonly offerTitle: string;
  readonly externalOfferId: string;
  readonly currentMaxPublishedStock: number | null;
  readonly realSellableStock?: number;
  readonly syncStockEnabled?: boolean;
}

function ListingStockCapDialogBody({
  productId,
  variantId,
  listingId,
  offerTitle,
  externalOfferId,
  currentMaxPublishedStock,
  realSellableStock,
  syncStockEnabled = true,
  onClose,
}: Omit<ListingStockCapDialogProps, "open" | "onOpenChange"> & {
  readonly onClose: () => void;
}) {
  const t = useTranslations("products.stockCap");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const updateListingMutation = useUpdateListingMutation(productId);

  const [value, setValue] = useState(
    currentMaxPublishedStock !== null ? String(currentMaxPublishedStock) : "",
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  const submitCap = async (nextCap: number | null) => {
    setValidationError(null);
    try {
      await updateListingMutation.mutateAsync({
        variantId,
        listingId,
        payload: { maxPublishedStock: nextCap },
      });
      toast.success(
        nextCap === null ? t("removedToastTitle") : t("savedToastTitle"),
        syncStockEnabled ? t("syncEnqueuedHint") : t("syncDisabledToastHint"),
      );
      onClose();
    } catch (err) {
      toast.error(
        t("saveFailedTitle"),
        isApiProblemError(err)
          ? (err.detail ?? err.title)
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed === "") {
      await submitCap(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1) {
      setValidationError(t("validationMinOne"));
      return;
    }
    await submitCap(parsed);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          <span>{t("title")}</span>
        </DialogTitle>
        <DialogDescription>
          {t("description", {
            offerTitle: offerTitle || `#${externalOfferId}`,
            offerId: externalOfferId,
          })}
        </DialogDescription>
      </DialogHeader>

      {!syncStockEnabled ? (
        <div
          role="status"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
        >
          {t("syncDisabledWarning")}
        </div>
      ) : null}

      {updateListingMutation.error ? (
        <ProblemAlert
          error={updateListingMutation.error}
          title={t("saveFailedTitle")}
        />
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="listing-max-stock-input"
          className="text-xs font-medium"
        >
          {t("inputLabel")}
        </label>
        <Input
          id="listing-max-stock-input"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          placeholder={t("inputPlaceholder")}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (validationError) setValidationError(null);
          }}
          className="tabular-nums"
        />
        {validationError ? (
          <p role="alert" className="text-xs text-destructive">
            {validationError}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {realSellableStock !== undefined
            ? t("helperWithRealStock", { stock: realSellableStock })
            : t("helper")}
        </p>
      </div>

      <DialogFooter className="gap-2 sm:justify-between">
        <div>
          {currentMaxPublishedStock !== null ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={updateListingMutation.isPending}
              onClick={() => void submitCap(null)}
            >
              {t("removeLimit")}
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={updateListingMutation.isPending}
            onClick={onClose}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={updateListingMutation.isPending}
          >
            <Check aria-hidden="true" className="size-3.5" />
            <span>
              {updateListingMutation.isPending ? t("saving") : t("save")}
            </span>
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function ListingStockCapDialog({
  open,
  onOpenChange,
  ...props
}: ListingStockCapDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open ? (
          <ListingStockCapDialogBody
            key={`${props.listingId}-${props.currentMaxPublishedStock ?? "none"}`}
            {...props}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
