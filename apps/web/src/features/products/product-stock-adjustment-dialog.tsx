"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  InventoryMovementType,
  type InventoryLevel,
  type ProductSummary,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAdjustStockMutation } from "@/features/inventory/use-inventory-queries";
import { listInventoryLevels } from "@/lib/api/inventory";
import { queryKeys } from "@/lib/query-keys";

export interface ProductStockAdjustmentDialogProps {
  readonly product: ProductSummary | null;
  readonly initialVariantId?: string;
  readonly onClose: () => void;
}

export function ProductStockAdjustmentDialog({
  product,
  initialVariantId,
  onClose,
}: ProductStockAdjustmentDialogProps) {
  const t = useTranslations("inventory.adjustDialog");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const toast = useToast();
  const adjustMutation = useAdjustStockMutation();

  const variants = product?.variants ?? [];
  const hasMultipleVariants = variants.length > 1;

  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    initialVariantId ?? "",
  );
  const [mode, setMode] = useState<"DELTA" | "SET">("DELTA");
  const [movementType, setMovementType] = useState<
    | InventoryMovementType.ADJUSTMENT
    | InventoryMovementType.RECEIPT
    | InventoryMovementType.RETURN
  >(InventoryMovementType.RECEIPT);
  const [delta, setDelta] = useState("1");
  const [quantity, setQuantity] = useState("0");
  const [reason, setReason] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const effectiveVariantId = hasMultipleVariants
    ? selectedVariantId
    : (variants[0]?.id ?? "");

  const levelsQuery = useQuery({
    queryKey: [
      ...queryKeys.inventory.all(),
      "product-adjust",
      effectiveVariantId,
    ],
    queryFn: ({ signal }) =>
      listInventoryLevels({ variantId: effectiveVariantId, limit: 50 }, signal),
    enabled: Boolean(product && effectiveVariantId),
  });

  const levels: readonly InventoryLevel[] = levelsQuery.data?.data ?? [];
  const effectiveLevel = levels[0] ?? null;

  const canSubmit =
    Boolean(effectiveVariantId) &&
    reason.trim().length > 0 &&
    !adjustMutation.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveVariantId || !product) return;

    const payload: StockAdjustmentRequest =
      mode === "SET"
        ? {
            mode: "SET",
            variantId: effectiveVariantId,
            quantity: Number.parseInt(quantity, 10) || 0,
            expectedStockVersion: effectiveLevel?.stockVersion ?? 0,
            reason: reason.trim(),
          }
        : {
            mode: "DELTA",
            variantId: effectiveVariantId,
            movementType,
            delta: Number.parseInt(delta, 10) || 0,
            reason: reason.trim(),
          };

    const res = await adjustMutation.mutateAsync({
      payload,
      idempotencyKey,
    });

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.products.all() }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(product.id),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all() }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      }),
    ]);

    const selectedVariant = product.variants.find(
      (v) => v.id === effectiveVariantId,
    );
    toast.success(
      t("toastSuccessTitle"),
      selectedVariant && selectedVariant.listingsCount > 0
        ? t("toastSuccessSyncDescription", { sellable: res.level.sellable })
        : t("toastSuccessDescription", { sellable: res.level.sellable }),
    );

    setReason("");
    setIdempotencyKey(crypto.randomUUID());
    onClose();
  };

  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {product ? product.name : t("description")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {hasMultipleVariants ? (
            <div className="space-y-1.5">
              <label
                htmlFor="product-adjust-variant"
                className="text-xs font-medium"
              >
                {tProducts("adjustDialog.variantLabel")}
              </label>
              <Select
                value={selectedVariantId}
                onValueChange={(val) => {
                  setSelectedVariantId(val ?? "");
                }}
              >
                <SelectTrigger id="product-adjust-variant" className="w-full">
                  <SelectValue
                    placeholder={tProducts("adjustDialog.selectVariant")}
                  >
                    {(() => {
                      const v = variants.find(
                        (item) => item.id === selectedVariantId,
                      );
                      return v
                        ? `${v.name} (${v.sku})`
                        : tProducts("adjustDialog.selectVariant");
                    })()}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {variants.map((variant) => (
                    <SelectItem key={variant.id} value={variant.id}>
                      {variant.name} ({variant.sku})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {effectiveVariantId && levelsQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">
              {tProducts("adjustDialog.loadingStock")}
            </p>
          ) : null}

          {effectiveLevel ? (
            <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/40 p-2.5 text-center text-xs">
              <div>
                <div className="text-muted-foreground">
                  {tProducts("columns.onHand")}
                </div>
                <div className="font-semibold tabular-nums">
                  {effectiveLevel.onHand}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {tProducts("columns.reserved")}
                </div>
                <div className="font-semibold tabular-nums">
                  {effectiveLevel.reserved}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {tProducts("columns.sellable")}
                </div>
                <div className="font-semibold tabular-nums">
                  {effectiveLevel.sellable}
                </div>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="product-adjust-mode"
              className="text-xs font-medium"
            >
              {t("mode")}
            </label>
            <Select
              value={mode}
              onValueChange={(val) => setMode(val === "SET" ? "SET" : "DELTA")}
            >
              <SelectTrigger id="product-adjust-mode" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DELTA">{t("modeDelta")}</SelectItem>
                <SelectItem value="SET">{t("modeSet")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {mode === "DELTA" ? (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="product-adjust-type"
                  className="text-xs font-medium"
                >
                  {t("movementType")}
                </label>
                <Select
                  value={movementType}
                  onValueChange={(val) => {
                    if (
                      val === InventoryMovementType.ADJUSTMENT ||
                      val === InventoryMovementType.RECEIPT ||
                      val === InventoryMovementType.RETURN
                    ) {
                      setMovementType(val);
                    }
                  }}
                >
                  <SelectTrigger id="product-adjust-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={InventoryMovementType.RECEIPT}>
                      RECEIPT
                    </SelectItem>
                    <SelectItem value={InventoryMovementType.ADJUSTMENT}>
                      ADJUSTMENT
                    </SelectItem>
                    <SelectItem value={InventoryMovementType.RETURN}>
                      RETURN
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="product-adjust-delta"
                  className="text-xs font-medium"
                >
                  {t("delta")}
                </label>
                <Input
                  id="product-adjust-delta"
                  type="number"
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                  required
                />
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="product-adjust-qty"
                className="text-xs font-medium"
              >
                {t("quantity")}
              </label>
              <Input
                id="product-adjust-qty"
                type="number"
                min={0}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="product-adjust-reason"
              className="text-xs font-medium"
            >
              {t("reason")}
            </label>
            <Input
              id="product-adjust-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>

          {adjustMutation.error ? (
            <ProblemAlert error={adjustMutation.error} title={t("title")} />
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {adjustMutation.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
