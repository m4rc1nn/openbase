"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  InventoryMovementType,
  type InventoryLevel,
  type ProductVariant,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { SegmentedControl } from "@/components/openbase/segmented-control";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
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
import { useAdjustStockMutation } from "./use-inventory-queries";
import { listInventoryLevels } from "@/lib/api/inventory";
import { queryKeys } from "@/lib/query-keys";

export interface VariantStockAdjustmentDialogProps {
  readonly productId: string;
  readonly productName: string;
  readonly variant: ProductVariant | null;
  readonly initialMode?: "SET" | "DELTA";
  readonly onClose: () => void;
}

interface VariantStockAdjustmentBodyProps {
  readonly productId: string;
  readonly productName: string;
  readonly variant: ProductVariant;
  readonly initialMode: "SET" | "DELTA";
  readonly onClose: () => void;
}

function VariantStockAdjustmentBody({
  productId,
  productName,
  variant,
  initialMode,
  onClose,
}: VariantStockAdjustmentBodyProps) {
  const t = useTranslations("inventory.adjustDialog");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const toast = useToast();
  const adjustMutation = useAdjustStockMutation();

  const [mode, setMode] = useState<"SET" | "DELTA">(initialMode);
  const [movementType, setMovementType] = useState<
    | InventoryMovementType.ADJUSTMENT
    | InventoryMovementType.RECEIPT
    | InventoryMovementType.RETURN
  >(InventoryMovementType.RECEIPT);
  const [delta, setDelta] = useState("1");
  const [quantity, setQuantity] = useState(() => String(variant.totalOnHand));
  const [minStockAlertOverride, setMinStockAlertOverride] = useState<
    string | null
  >(null);
  const [expiresAt, setExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const levelsQuery = useQuery({
    queryKey: [...queryKeys.inventory.all(), "variant-adjust", variant.id],
    queryFn: ({ signal }) =>
      listInventoryLevels({ variantId: variant.id, limit: 1 }, signal),
  });

  const levels: readonly InventoryLevel[] = levelsQuery.data?.data ?? [];
  const effectiveLevel = levels[0] ?? null;

  const displayOnHand = effectiveLevel?.onHand ?? variant.totalOnHand;
  const displayReserved = effectiveLevel?.reserved ?? variant.totalReserved;
  const displaySellable = effectiveLevel?.sellable ?? variant.totalSellable;
  const resolvedMinStockAlert =
    effectiveLevel !== null
      ? effectiveLevel.minStockAlert
      : (variant.minStockAlert ?? null);
  const minStockAlert =
    minStockAlertOverride ??
    (resolvedMinStockAlert !== null && resolvedMinStockAlert !== undefined
      ? String(resolvedMinStockAlert)
      : "");

  const parsedDelta = Number.parseInt(delta, 10);
  const parsedQuantity = Number.parseInt(quantity, 10);
  const trimmedMinStockAlert = minStockAlert.trim();
  const parsedMinStockAlert =
    trimmedMinStockAlert.length > 0
      ? Number.parseInt(trimmedMinStockAlert, 10)
      : null;
  const isPositiveStockChange =
    mode === "DELTA"
      ? Number.isFinite(parsedDelta) && parsedDelta > 0
      : Number.isFinite(parsedQuantity) && parsedQuantity > displayOnHand;

  const projectedOnHand =
    mode === "DELTA"
      ? displayOnHand + (Number.isFinite(parsedDelta) ? parsedDelta : 0)
      : Number.isFinite(parsedQuantity)
        ? parsedQuantity
        : displayOnHand;
  const projectedSellable = Math.max(0, projectedOnHand - displayReserved);
  const isBelowReserved = projectedOnHand < displayReserved;
  const hasStockChange = projectedOnHand !== displayOnHand;

  const trimmedExpiresAt = expiresAt.trim();
  const effectiveExpiresAt =
    isPositiveStockChange && trimmedExpiresAt.length > 0
      ? trimmedExpiresAt
      : undefined;

  const canSubmit =
    !levelsQuery.isLoading &&
    !levelsQuery.isError &&
    effectiveLevel !== null &&
    reason.trim().length > 0 &&
    !adjustMutation.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveLevel) {
      return;
    }

    const payload: StockAdjustmentRequest =
      mode === "SET"
        ? {
            mode: "SET",
            variantId: variant.id,
            quantity: Number.isFinite(parsedQuantity) ? parsedQuantity : 0,
            minStockAlert:
              parsedMinStockAlert !== null &&
              Number.isFinite(parsedMinStockAlert) &&
              parsedMinStockAlert >= 0
                ? parsedMinStockAlert
                : null,
            expectedStockVersion: effectiveLevel.stockVersion,
            ...(effectiveExpiresAt ? { expiresAt: effectiveExpiresAt } : {}),
            reason: reason.trim(),
          }
        : {
            mode: "DELTA",
            variantId: variant.id,
            movementType,
            delta: Number.isFinite(parsedDelta) ? parsedDelta : 0,
            ...(effectiveExpiresAt ? { expiresAt: effectiveExpiresAt } : {}),
            reason: reason.trim(),
          };

    const res = await adjustMutation.mutateAsync({
      payload,
      idempotencyKey,
    });

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.products.all() }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all() }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      }),
    ]);

    toast.success(
      t("toastSuccessTitle"),
      variant.listingsCount > 0
        ? t("toastSuccessSyncDescription", { sellable: res.level.sellable })
        : t("toastSuccessDescription", { sellable: res.level.sellable }),
    );

    setReason("");
    setExpiresAt("");
    setIdempotencyKey(crypto.randomUUID());
    onClose();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>
          {productName} · {variant.name} (
          <span translate="no" className="font-mono">
            {variant.sku}
          </span>
          )
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        {levelsQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">
            {tProducts("adjustDialog.loadingStock")}
          </p>
        ) : null}

        <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/40 p-2.5 text-center text-xs">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {tProducts("columns.onHand")}
            </div>
            <div className="font-semibold tabular-nums">{displayOnHand}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">
              {tProducts("columns.reserved")}
            </div>
            <div className="font-semibold tabular-nums">{displayReserved}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">
              {tProducts("columns.sellable")}
            </div>
            <div className="font-semibold tabular-nums">{displaySellable}</div>
          </div>
        </div>

        {hasStockChange ? (
          <div
            className={
              isBelowReserved
                ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive tabular-nums"
                : "rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground tabular-nums"
            }
          >
            {t("previewChange", {
              onHandBefore: displayOnHand,
              onHandAfter: projectedOnHand,
              sellableBefore: displaySellable,
              sellableAfter: projectedSellable,
            })}
            {isBelowReserved ? (
              <span className="mt-1 block font-medium">
                {t("belowReservedWarning", { reserved: displayReserved })}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <span className="block text-xs font-medium">{t("mode")}</span>
          <SegmentedControl
            ariaLabel={t("mode")}
            fullWidth
            value={mode}
            onChange={(next) => {
              setMode(next);
              if (next === "SET") {
                setQuantity(String(displayOnHand));
              }
            }}
            options={[
              { value: "SET", label: t("modeSet") },
              { value: "DELTA", label: t("modeDelta") },
            ]}
          />
        </div>

        {mode === "DELTA" ? (
          <>
            <div className="space-y-1.5">
              <label
                htmlFor="variant-adjust-type"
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
                <SelectTrigger id="variant-adjust-type" className="w-full">
                  <SelectValue>
                    {t(`movementTypes.${movementType}`)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={InventoryMovementType.RECEIPT}>
                    {t("movementTypes.RECEIPT")}
                  </SelectItem>
                  <SelectItem value={InventoryMovementType.ADJUSTMENT}>
                    {t("movementTypes.ADJUSTMENT")}
                  </SelectItem>
                  <SelectItem value={InventoryMovementType.RETURN}>
                    {t("movementTypes.RETURN")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="variant-adjust-delta"
                className="text-xs font-medium"
              >
                {t("delta")}
              </label>
              <Input
                id="variant-adjust-delta"
                type="number"
                inputMode="numeric"
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                required
                className="tabular-nums"
              />
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="variant-adjust-qty"
                className="text-xs font-medium"
              >
                {t("quantity")}
              </label>
              <Input
                id="variant-adjust-qty"
                type="number"
                inputMode="numeric"
                min={0}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="variant-adjust-min-alert"
                className="text-xs font-medium"
              >
                {t("minStockAlertLabel")}
              </label>
              <Input
                id="variant-adjust-min-alert"
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="—"
                value={minStockAlert}
                onChange={(e) => setMinStockAlertOverride(e.target.value)}
                className="tabular-nums"
              />
              <p className="text-[11px] text-muted-foreground">
                {t("minStockAlertHint")}
              </p>
            </div>
          </div>
        )}

        {isPositiveStockChange ? (
          <div className="space-y-1.5">
            <label
              htmlFor="variant-adjust-expires-at"
              className="text-xs font-medium"
            >
              {tProducts("expiry.expiryDateLabel")}
            </label>
            <div className="flex items-center gap-1.5">
              <Input
                id="variant-adjust-expires-at"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="tabular-nums"
              />
              {expiresAt ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground"
                  aria-label={tProducts("expiry.clearExpiryAria")}
                  onClick={() => setExpiresAt("")}
                >
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              ) : null}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {tProducts("expiry.expiryDateHint")}
            </p>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label
            htmlFor="variant-adjust-reason"
            className="text-xs font-medium"
          >
            {t("reason")}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                "inventoryCount",
                "stockCorrection",
                "damaged",
                "customerReturn",
              ] as const
            ).map((presetKey) => {
              const label = t(`presets.${presetKey}`);
              return (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => setReason(label)}
                  className="rounded-md border bg-muted/40 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {label}
                </button>
              );
            })}
          </div>
          <Input
            id="variant-adjust-reason"
            autoComplete="off"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </div>

        {adjustMutation.error ? (
          <ProblemAlert error={adjustMutation.error} title={t("title")} />
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {adjustMutation.isPending ? t("submitting") : t("submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function VariantStockAdjustmentDialog({
  productId,
  productName,
  variant,
  initialMode = "SET",
  onClose,
}: VariantStockAdjustmentDialogProps) {
  return (
    <Dialog open={Boolean(variant)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent layout="sticky" className="sm:max-w-md">
        {variant ? (
          <VariantStockAdjustmentBody
            key={variant.id}
            productId={productId}
            productName={productName}
            variant={variant}
            initialMode={initialMode}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
