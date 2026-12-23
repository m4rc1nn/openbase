"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  InventoryMovementType,
  ProductStatus,
  ProductVariantKind,
} from "@openbase/contracts";
import type { InventoryLot, StockAdjustmentRequest } from "@openbase/contracts";
import { ProblemAlert } from "@/components/openbase/problem-alert";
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
import { useBulkAdjustStockMutation } from "@/features/products/use-inventory-queries";
import { listProducts } from "@/lib/api";
import { listInventoryLots } from "@/lib/api/inventory";
import { queryKeys } from "@/lib/query-keys";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";

export type Mode = "add" | "remove";

interface MovementLine {
  readonly id: string;
  readonly variantId: string;
  readonly quantity: string;
  readonly lotId: string;
  readonly expiresAt: string | null;
}

function newLine(): MovementLine {
  return {
    id: crypto.randomUUID(),
    variantId: "",
    quantity: "1",
    lotId: "auto",
    expiresAt: null,
  };
}

function MovementLineEditor({
  line,
  mode,
  open,
  lots,
  canRemove,
  onChange,
  onRemove,
}: {
  readonly line: MovementLine;
  readonly mode: Mode;
  readonly open: boolean;
  readonly lots: readonly InventoryLot[];
  readonly canRemove: boolean;
  readonly onChange: (line: MovementLine) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("inventoryWorkspace.movementPanel");
  const [search, setSearch] = useState("");
  const productsQuery = useQuery({
    queryKey: ["inventory-movement-products", search],
    queryFn: ({ signal }) =>
      listProducts(
        {
          status: ProductStatus.ACTIVE,
          kind: ProductVariantKind.STANDARD,
          search: search.trim() || undefined,
          limit: 30,
        },
        signal,
      ),
    enabled: open,
  });
  const variants = useMemo(
    () =>
      (productsQuery.data?.data ?? []).flatMap((product) =>
        product.variants
          .filter((variant) => variant.kind !== ProductVariantKind.BUNDLE)
          .map((variant) => ({
            ...variant,
            displayName: `${product.name}${variant.name ? ` · ${variant.name}` : ""}`,
          })),
      ),
    [productsQuery.data],
  );
  const selectedVariant = variants.find(
    (variant) => variant.id === line.variantId,
  );
  const selectedLot = lots.find((lot) => lot.id === line.lotId);
  const effectiveExpiry =
    line.expiresAt ??
    (line.lotId === "auto" ? lots[0]?.expiresAt : selectedLot?.expiresAt) ??
    "";

  return (
    <div className="grid gap-3 rounded-lg border bg-card p-3 md:grid-cols-[minmax(12rem,1.5fr)_minmax(8rem,1fr)_minmax(7rem,0.8fr)_auto] md:items-end">
      <div className="space-y-1.5">
        <label
          htmlFor={`movement-search-${line.id}`}
          className="text-xs font-medium"
        >
          {t("product")}
        </label>
        <Input
          id={`movement-search-${line.id}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("searchPlaceholder")}
        />
        <select
          aria-label={t("product")}
          className="h-10 w-full rounded-md border border-input bg-background px-3"
          value={line.variantId}
          onChange={(event) =>
            onChange({
              ...line,
              variantId: event.target.value,
              lotId: "auto",
              expiresAt: null,
            })
          }
          required
        >
          <option value="">
            {productsQuery.isLoading
              ? t("loadingProducts")
              : t("chooseProduct")}
          </option>
          {variants.map((variant) => (
            <option key={variant.id} value={variant.id}>
              {variant.displayName} · {variant.sku}
            </option>
          ))}
        </select>
        {selectedVariant ? (
          <p className="text-xs text-muted-foreground">
            {t("currentStock", { quantity: selectedVariant.totalOnHand })}
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <label
          htmlFor={`movement-quantity-${line.id}`}
          className="text-xs font-medium"
        >
          {t("quantity")}
        </label>
        <Input
          id={`movement-quantity-${line.id}`}
          type="number"
          min="1"
          step="1"
          inputMode="numeric"
          value={line.quantity}
          onChange={(event) =>
            onChange({ ...line, quantity: event.target.value })
          }
          required
        />
      </div>
      <div className="space-y-1.5">
        {lots.length > 0 ? (
          <>
            <label
              htmlFor={`movement-batch-${line.id}`}
              className="text-xs font-medium"
            >
              {mode === "add" ? t("receiptBatch") : t("batch")}
            </label>
            <select
              id={`movement-batch-${line.id}`}
              className="h-10 w-full rounded-md border border-input bg-background px-3"
              value={line.lotId}
              onChange={(event) =>
                onChange({
                  ...line,
                  lotId: event.target.value,
                  expiresAt: null,
                })
              }
            >
              <option value="auto">{t("automaticBatch")}</option>
              {lots.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.expiresAt
                    ? t("batchExpiry", {
                        date: lot.expiresAt,
                        quantity: lot.remainingQuantity,
                      })
                    : t("batchNoExpiry", { quantity: lot.remainingQuantity })}
                </option>
              ))}
            </select>
          </>
        ) : null}
        {mode === "add" ? (
          <>
            <label
              htmlFor={`movement-expiry-${line.id}`}
              className="text-xs font-medium"
            >
              {t("expiry")}
            </label>
            <Input
              id={`movement-expiry-${line.id}`}
              type="date"
              value={effectiveExpiry}
              onChange={(event) =>
                onChange({ ...line, expiresAt: event.target.value })
              }
            />
          </>
        ) : lots.length === 0 ? (
          <p className="flex h-10 items-center text-xs text-muted-foreground">
            {t("noActiveBatches")}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("removeLine")}
        disabled={!canRemove}
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

export function InventoryMovementPanel({
  open,
  mode,
  onClose,
}: {
  readonly open: boolean;
  readonly mode: Mode;
  readonly onClose: () => void;
}) {
  const t = useTranslations("inventoryWorkspace.movementPanel");
  const [lines, setLines] = useState<MovementLine[]>([
    {
      id: "initial-line",
      variantId: "",
      quantity: "1",
      lotId: "auto",
      expiresAt: null,
    },
  ]);
  const [reason, setReason] = useState("");
  const [partialCount, setPartialCount] = useState(0);
  const lotsQueries = useQueries({
    queries: lines.map((line) => ({
      queryKey: queryKeys.inventory.lots({
        variantId: line.variantId,
        activeOnly: true,
        limit: 100,
      }),
      queryFn: ({ signal }) =>
        listInventoryLots(
          { variantId: line.variantId, activeOnly: true, limit: 100 },
          signal,
        ),
      enabled: Boolean(line.variantId) && open,
    })),
  });
  const adjustment = useBulkAdjustStockMutation();
  const lotsLoading = lotsQueries.some(
    (query, index) => Boolean(lines[index]?.variantId) && query.isLoading,
  );
  const selectedIds = lines.map((line) => line.variantId).filter(Boolean);
  const hasDuplicateProducts = new Set(selectedIds).size !== selectedIds.length;
  const linesAreValid =
    lines.length > 0 &&
    selectedIds.length === lines.length &&
    !hasDuplicateProducts &&
    lines.every(
      (line) =>
        Number.isInteger(Number(line.quantity)) && Number(line.quantity) > 0,
    );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linesAreValid || !reason.trim() || lotsLoading) return;
    const items: StockAdjustmentRequest[] = lines.map((line, index) => {
      const quantity = Number(line.quantity);
      const currentLots = lotsQueries[index]?.data?.data ?? [];
      const selectedLot = currentLots.find((lot) => lot.id === line.lotId);
      const expiry =
        line.expiresAt ??
        (line.lotId === "auto"
          ? currentLots[0]?.expiresAt
          : selectedLot?.expiresAt) ??
        undefined;
      return mode === "add"
        ? {
            mode: "DELTA",
            variantId: line.variantId,
            movementType: InventoryMovementType.RECEIPT,
            delta: quantity,
            ...(expiry ? { expiresAt: expiry } : {}),
            reason: reason.trim(),
          }
        : {
            mode: "DELTA",
            variantId: line.variantId,
            movementType: InventoryMovementType.ADJUSTMENT,
            delta: -quantity,
            ...(line.lotId !== "auto" ? { lotId: line.lotId } : {}),
            reason: reason.trim(),
          };
    });
    const response = await adjustment.mutateAsync({
      idempotencyKey: crypto.randomUUID(),
      payload: { items },
    });
    if (response.errorCount > 0 || response.conflictCount > 0) {
      const failedVariantIds = new Set(
        response.results
          .filter((result) => result.status !== "APPLIED")
          .map((result) => result.variantId),
      );
      setLines((current) =>
        current.filter((line) => failedVariantIds.has(line.variantId)),
      );
      setPartialCount(response.errorCount + response.conflictCount);
      return;
    }
    setLines([newLine()]);
    setReason("");
    setPartialCount(0);
    onClose();
  }

  function updateLine(id: string, next: MovementLine) {
    setLines((current) =>
      current.map((line) => (line.id === id ? next : line)),
    );
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              {mode === "add" ? t("addTitle") : t("removeTitle")}
            </DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {lines.map((line, index) => (
              <MovementLineEditor
                key={line.id}
                line={line}
                mode={mode}
                open={open}
                lots={lotsQueries[index]?.data?.data ?? []}
                canRemove={lines.length > 1}
                onChange={(next) => updateLine(line.id, next)}
                onRemove={() =>
                  setLines((current) =>
                    current.filter((entry) => entry.id !== line.id),
                  )
                }
              />
            ))}
          </div>
          {hasDuplicateProducts ? (
            <p className="text-sm text-destructive">{t("duplicateProduct")}</p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => setLines((current) => [...current, newLine()])}
            disabled={lines.length >= 100}
          >
            <Plus aria-hidden="true" />
            {t("addLine")}
          </Button>
          <div className="space-y-1.5">
            <label
              htmlFor="inventory-movement-reason"
              className="text-sm font-medium"
            >
              {t("reason")}
            </label>
            <Input
              id="inventory-movement-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
          </div>
          {adjustment.error ? (
            <ProblemAlert error={adjustment.error} title={t("saveError")} />
          ) : null}
          {partialCount > 0 ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              {t("partialError", { count: partialCount })}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                !linesAreValid ||
                !reason.trim() ||
                lotsLoading ||
                adjustment.isPending
              }
            >
              {adjustment.isPending ? t("saving") : t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
