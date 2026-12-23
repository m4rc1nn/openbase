"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { InventoryMovementType, type InventoryLot } from "@openbase/contracts";
import { useTranslations, useLocale } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetHeader,
  SheetDescription,
} from "@/components/ui/sheet";
import { adjustInventoryStock, updateInventoryLot } from "@/lib/api/inventory";
import { queryKeys } from "@/lib/query-keys";
import { useInventoryLots } from "@/features/products/use-inventory-queries";
import { formatIsoCalendarDate } from "@/features/products/expiry";

export type LotAction = {
  mode: "date" | "split" | "dispose";
  lot: InventoryLot;
  others?: InventoryLot[];
};
export function LotButtons({
  lot,
  open,
}: {
  lot: InventoryLot;
  open: (action: LotAction) => void;
}) {
  const t = useTranslations("inventoryWorkspace");
  return (
    <div className="flex flex-wrap gap-1">
      <Button
        size="sm"
        variant="outline"
        onClick={() => open({ mode: "date", lot })}
      >
        {lot.expiresAt ? t("editDate") : t("addDate")}
      </Button>
      {lot.remainingQuantity > 1 && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => open({ mode: "split", lot })}
        >
          {t("split")}
        </Button>
      )}
      {lot.daysLeft != null && lot.daysLeft < 0 && (
        <Button
          size="sm"
          variant="outline"
          className="text-destructive"
          onClick={() => open({ mode: "dispose", lot })}
        >
          {t("dispose")}
        </Button>
      )}
    </div>
  );
}

export function LotDialog({
  action,
  close,
  done,
}: {
  action: LotAction;
  close: () => void;
  done: () => void;
}) {
  const { mode, lot, others = [] } = action;
  const t = useTranslations("inventoryWorkspace");
  const client = useQueryClient();
  const [date, setDate] = useState(others.length ? "" : (lot.expiresAt ?? ""));
  const [parts, setParts] = useState([{ quantity: "1", expiresAt: "" }]);
  const [requestId] = useState(() => crypto.randomUUID());
  const remaining =
    lot.remainingQuantity -
    parts.reduce((sum, p) => sum + Number(p.quantity), 0);
  const split = mode === "split";
  const dispose = mode === "dispose";
  const valid = split
    ? remaining > 0 &&
      parts.every(
        (p) => Number.isInteger(Number(p.quantity)) && Number(p.quantity) > 0,
      )
    : dispose ||
      (others.length ? Boolean(date) : date !== (lot.expiresAt ?? ""));
  const mutation = useMutation({
    mutationFn: async () => {
      if (dispose) {
        await adjustInventoryStock(
          {
            mode: "DELTA",
            movementType: InventoryMovementType.ADJUSTMENT,
            variantId: lot.variantId,
            lotId: lot.id,
            expiredOnly: true,
            expectedLotUpdatedAt: lot.updatedAt,
            delta: -lot.remainingQuantity,
            reason: t("disposalReason", {
              lot: lot.id.slice(-8).toUpperCase(),
              date: lot.expiresAt ?? "",
            }),
          },
          requestId,
        );
      } else {
        await updateInventoryLot(lot.id, {
          expectedUpdatedAt: lot.updatedAt,
          expiresAt: date || null,
          ...(split
            ? {
                splitOff: parts.map((p) => ({
                  quantity: Number(p.quantity),
                  expiresAt: p.expiresAt || null,
                })),
              }
            : {}),
          ...(others.length
            ? {
                additionalLots: others.map((row) => ({
                  id: row.id,
                  expectedUpdatedAt: row.updatedAt,
                })),
              }
            : {}),
        });
      }
    },
    onSuccess: done,
    onSettled: () => {
      for (const key of [
        queryKeys.inventory.all(),
        queryKeys.products.all(),
        queryKeys.deliveries.all(),
        queryKeys.marketplaceOffers.all(),
      ])
        void client.invalidateQueries({ queryKey: key });
    },
  });
  const pending = mutation.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent
        showCloseButton={!pending}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
      >
        <DialogTitle>
          {dispose
            ? t("confirmDisposal")
            : split
              ? t("split")
              : others.length
                ? t("bulkDate", { count: others.length + 1 })
                : t("editDate")}
        </DialogTitle>
        <DialogDescription>
          {others.length
            ? t("bulkHelp")
            : [
                lot.productName,
                lot.variantName,
                lot.sku,
                "#" + lot.id.slice(-8).toUpperCase(),
                t("units", { count: lot.remainingQuantity }),
              ]
                .filter(Boolean)
                .join(" · ")}
        </DialogDescription>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !pending) mutation.mutate();
          }}
        >
          {dispose ? (
            <p className="text-sm text-destructive">
              {t("disposalHelp", {
                count: lot.remainingQuantity,
                date: lot.expiresAt ?? "",
              })}
            </p>
          ) : (
            <fieldset disabled={pending} className="space-y-3">
              {others.length > 0 && (
                <ul className="max-h-32 overflow-auto text-sm">
                  {[lot, ...others].map((row) => (
                    <li key={row.id}>
                      {row.productName} · {row.sku} ·{" "}
                      {row.expiresAt ?? t("noExpiry")} ·{" "}
                      {t("units", { count: row.remainingQuantity })}
                    </li>
                  ))}
                </ul>
              )}
              {split && <p className="text-sm">{t("splitHelp")}</p>}
              <label className="block text-sm font-medium">
                {split
                  ? t("original", { count: Math.max(0, remaining) })
                  : t("expiry")}
                <Input
                  type="date"
                  required={others.length > 0}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              {!others.length && date && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDate("")}
                >
                  {t("clearDate")}
                </Button>
              )}
              {split && (
                <>
                  {parts.map((part, index) => (
                    <div
                      key={index}
                      className="flex flex-wrap items-end gap-2 rounded-md border p-3"
                    >
                      <label className="text-sm">
                        {t("quantity")}
                        <Input
                          type="number"
                          min={1}
                          max={lot.remainingQuantity - 1}
                          required
                          className="w-24"
                          value={part.quantity}
                          onChange={(e) =>
                            setParts(
                              parts.map((p, i) =>
                                i === index
                                  ? { ...p, quantity: e.target.value }
                                  : p,
                              ),
                            )
                          }
                        />
                      </label>
                      <label className="text-sm">
                        {t("expiry")}
                        <Input
                          type="date"
                          value={part.expiresAt}
                          onChange={(e) =>
                            setParts(
                              parts.map((p, i) =>
                                i === index
                                  ? { ...p, expiresAt: e.target.value }
                                  : p,
                              ),
                            )
                          }
                        />
                      </label>
                      {parts.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setParts(parts.filter((_, i) => i !== index))
                          }
                        >
                          {t("removeRow")}
                        </Button>
                      )}
                    </div>
                  ))}
                  {remaining < 1 && (
                    <p role="alert" className="text-sm text-destructive">
                      {t("keepOne")}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={remaining <= 1 || parts.length >= 99}
                    onClick={() =>
                      setParts([...parts, { quantity: "1", expiresAt: "" }])
                    }
                  >
                    {t("addPart")}
                  </Button>
                </>
              )}
            </fieldset>
          )}
          {mutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("lotError")}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={close}
            >
              {t("cancelLot")}
            </Button>
            <Button
              type="submit"
              variant={dispose ? "destructive" : "default"}
              disabled={!valid || pending}
            >
              {pending
                ? t("savingLot")
                : dispose
                  ? t("disposeCount", { count: lot.remainingQuantity })
                  : t("saveLot")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LotSheet({
  lot,
  close,
  open,
  canWrite,
}: {
  lot: InventoryLot;
  close: () => void;
  open: (action: LotAction) => void;
  canWrite: boolean;
}) {
  const t = useTranslations("inventoryWorkspace");
  const locale = useLocale();
  const [offset, setOffset] = useState(0);
  const [all, setAll] = useState(false);
  const query = useInventoryLots({
    variantId: lot.variantId,
    activeOnly: !all,
    limit: 100,
    offset,
  });
  return (
    <Sheet
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <SheetContent className="overflow-y-auto data-[side=right]:sm:max-w-md">
        <SheetHeader>
          <SheetTitle>
            {lot.productName} {lot.variantName}
          </SheetTitle>
          <SheetDescription>
            {lot.sku} · {t("lots")}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                setAll(e.target.checked);
                setOffset(0);
              }}
            />
            {t("includeDepleted")}
          </label>
          {query.isLoading && t("loading")}
          {query.error && t("loadError")}
          {query.data?.data.length === 0 && t("noResults")}
          {query.data?.data.map((row) => (
            <div key={row.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex justify-between gap-2 font-medium">
                <span
                  className={(row.daysLeft ?? 0) < 0 ? "text-destructive" : ""}
                >
                  {row.expiresAt
                    ? formatIsoCalendarDate(row.expiresAt, locale)
                    : t("noExpiry")}
                </span>
                {t("units", { count: row.remainingQuantity })}
              </div>
              <div className="text-muted-foreground">
                #{row.id.slice(-8).toUpperCase()} ·{" "}
                {row.deliveryNumber ?? t("unlinkedLot")}
              </div>
              {canWrite && row.remainingQuantity > 0 && (
                <LotButtons lot={row} open={open} />
              )}
            </div>
          ))}
          {offset > 0 && (
            <Button variant="outline" onClick={() => setOffset(offset - 100)}>
              {t("previous")}
            </Button>
          )}
          {query.data?.hasMore && (
            <Button variant="outline" onClick={() => setOffset(offset + 100)}>
              {t("next")}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
