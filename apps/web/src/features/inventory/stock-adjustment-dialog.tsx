"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  InventoryMovementType,
  type InventoryLevel,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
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
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useAdjustStockMutation } from "./use-inventory-queries";

export interface StockAdjustmentDialogProps {
  readonly level: InventoryLevel | null;
  readonly onClose: () => void;
}

export function StockAdjustmentDialog({
  level,
  onClose,
}: StockAdjustmentDialogProps) {
  const t = useTranslations("inventory.adjustDialog");
  const tCommon = useTranslations("common");
  const adjustMutation = useAdjustStockMutation();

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!level) return;

    const payload: StockAdjustmentRequest =
      mode === "SET"
        ? {
            mode: "SET",
            warehouseId: level.warehouseId,
            variantId: level.variantId,
            quantity: Number.parseInt(quantity, 10) || 0,
            expectedStockVersion: level.stockVersion,
            reason: reason.trim(),
          }
        : {
            mode: "DELTA",
            warehouseId: level.warehouseId,
            variantId: level.variantId,
            movementType,
            delta: Number.parseInt(delta, 10) || 0,
            reason: reason.trim(),
          };

    await adjustMutation.mutateAsync({
      payload,
      idempotencyKey,
    });

    setReason("");
    setIdempotencyKey(crypto.randomUUID());
    onClose();
  };

  return (
    <Dialog open={Boolean(level)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {level
              ? `${level.sku} · ${level.warehouseCode} (v${level.stockVersion})`
              : t("description")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {adjustMutation.error ? (
            <ProblemAlert error={adjustMutation.error} title={t("title")} />
          ) : null}

          <div className="space-y-1.5">
            <span className="text-sm font-medium">{t("mode")}</span>
            <Select
              value={mode}
              onValueChange={(val) => {
                setMode(val === "SET" ? "SET" : "DELTA");
                setIdempotencyKey(crypto.randomUUID());
              }}
            >
              <SelectTrigger>
                <SelectValue>
                  {mode === "SET" ? t("modeSet") : t("modeDelta")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DELTA">{t("modeDelta")}</SelectItem>
                <SelectItem value="SET">{t("modeSet")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {mode === "DELTA" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-sm font-medium">{t("movementType")}</span>
                <Select
                  value={movementType}
                  onValueChange={(val) => {
                    if (
                      val === InventoryMovementType.RECEIPT ||
                      val === InventoryMovementType.RETURN ||
                      val === InventoryMovementType.ADJUSTMENT
                    ) {
                      setMovementType(val);
                    }
                    setIdempotencyKey(crypto.randomUUID());
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>{movementType}</SelectValue>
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
                <label className="text-sm font-medium" htmlFor="adj-delta">
                  {t("delta")}
                </label>
                <Input
                  id="adj-delta"
                  type="number"
                  step="1"
                  required
                  value={delta}
                  onChange={(e) => {
                    setDelta(e.target.value);
                    setIdempotencyKey(crypto.randomUUID());
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="adj-qty">
                {t("quantity")}
              </label>
              <Input
                id="adj-qty"
                type="number"
                min="0"
                step="1"
                required
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  setIdempotencyKey(crypto.randomUUID());
                }}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="adj-reason">
              {t("reason")}
            </label>
            <Input
              id="adj-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={adjustMutation.isPending}>
              {adjustMutation.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
