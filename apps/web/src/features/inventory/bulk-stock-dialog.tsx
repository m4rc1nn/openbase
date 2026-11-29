"use client";

import { useState } from "react";
import {
  InventoryMovementType,
  type BulkStockAdjustmentResponse,
  type InventoryLevel,
  type StockAdjustmentRequest,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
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
import { useBulkAdjustStockMutation } from "./use-inventory-queries";

export type BulkStockMode = "INCREASE" | "DECREASE" | "SET";

export interface BulkStockDialogProps {
  readonly open: boolean;
  readonly mode: BulkStockMode;
  readonly levels: readonly InventoryLevel[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onCompleted?: (result: BulkStockAdjustmentResponse) => void;
}

export function BulkStockDialog({
  open,
  mode,
  levels,
  onOpenChange,
  onCompleted,
}: BulkStockDialogProps) {
  const t = useTranslations("inventory.bulkDialog");
  const tCommon = useTranslations("common");
  const bulkMutation = useBulkAdjustStockMutation();

  const [amount, setAmount] = useState(mode === "SET" ? "0" : "1");
  const [reason, setReason] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [result, setResult] = useState<BulkStockAdjustmentResponse | null>(
    null,
  );

  const skuByKey = new Map(
    levels.map((lvl) => [`${lvl.warehouseId}:${lvl.variantId}`, lvl]),
  );

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setResult(null);
      setReason("");
      setIdempotencyKey(crypto.randomUUID());
      bulkMutation.reset();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (levels.length === 0 || !reason.trim()) return;

    const parsed = Number.parseInt(amount, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return;

    const items: StockAdjustmentRequest[] = levels.map((lvl) => {
      if (mode === "SET") {
        return {
          mode: "SET",
          warehouseId: lvl.warehouseId,
          variantId: lvl.variantId,
          quantity: parsed,
          expectedStockVersion: lvl.stockVersion,
          reason: reason.trim(),
        };
      }
      return {
        mode: "DELTA",
        warehouseId: lvl.warehouseId,
        variantId: lvl.variantId,
        movementType:
          mode === "INCREASE"
            ? InventoryMovementType.RECEIPT
            : InventoryMovementType.ADJUSTMENT,
        delta: mode === "INCREASE" ? parsed : -parsed,
        reason: reason.trim(),
      };
    });

    const res = await bulkMutation.mutateAsync({
      payload: { items },
      idempotencyKey,
    });
    setResult(res);
    onCompleted?.(res);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(`title.${mode}`)}</DialogTitle>
          <DialogDescription>
            {t("description", { count: levels.length })}
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            {bulkMutation.error ? (
              <ProblemAlert
                error={bulkMutation.error}
                title={t(`title.${mode}`)}
              />
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="bulk-stock-amount"
                className="text-sm font-medium"
              >
                {mode === "SET" ? t("quantityLabel") : t("deltaLabel")}
              </label>
              <Input
                id="bulk-stock-amount"
                type="number"
                min={mode === "SET" ? "0" : "1"}
                step="1"
                required
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setIdempotencyKey(crypto.randomUUID());
                }}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bulk-stock-reason"
                className="text-sm font-medium"
              >
                {t("reasonLabel")}
              </label>
              <Input
                id="bulk-stock-reason"
                required
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setIdempotencyKey(crypto.randomUUID());
                }}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={bulkMutation.isPending}>
                {bulkMutation.isPending ? t("submitting") : t("submit")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-lg border p-3 text-xs">
              <div>
                {t("applied")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.appliedCount}
                </span>
              </div>
              <div>
                {t("conflicts")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.conflictCount}
                </span>
              </div>
              <div>
                {t("errors")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.errorCount}
                </span>
              </div>
            </div>

            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border p-2 text-xs">
              {result.results.map((item) => {
                const matched = skuByKey.get(
                  `${item.warehouseId}:${item.variantId}`,
                );
                return (
                  <div
                    key={`${item.warehouseId}:${item.variantId}`}
                    className="flex items-center justify-between gap-2 border-b pb-1.5 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <span translate="no" className="font-mono font-medium">
                        {matched?.sku ?? item.variantId}
                      </span>
                      {matched ? (
                        <span className="ml-1.5 text-muted-foreground">
                          ({matched.warehouseCode})
                        </span>
                      ) : null}
                      {item.error ? (
                        <p className="truncate text-destructive">
                          {item.error}
                        </p>
                      ) : null}
                    </div>
                    <Badge
                      variant={
                        item.status === "APPLIED" ? "default" : "destructive"
                      }
                    >
                      {item.status}
                    </Badge>
                  </div>
                );
              })}
            </div>

            <DialogFooter>
              <Button type="button" onClick={() => handleClose(false)}>
                {tCommon("close")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
