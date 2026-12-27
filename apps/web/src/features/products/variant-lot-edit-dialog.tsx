"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DeliveryDetail,
  DeliveryItem,
  InventoryLot,
} from "@openbase/contracts";
import { ExternalLink, Loader2, Minus, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { getDelivery, updateDelivery, updateInventoryLot } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

function parseOptionalPrice(raw: string): number | null | "invalid" {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999999999.99) {
    return "invalid";
  }
  return Math.round(parsed * 100) / 100;
}

export interface VariantLotEditDialogProps {
  readonly lot: InventoryLot | null;
  readonly onClose: () => void;
}

export function VariantLotEditDialog({
  lot,
  onClose,
}: VariantLotEditDialogProps) {
  return (
    <Dialog
      open={Boolean(lot)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent layout="sticky" className="sm:max-w-md">
        {lot ? (
          lot.deliveryId ? (
            <DeliveryLotLoader
              lot={lot}
              deliveryId={lot.deliveryId}
              onClose={onClose}
            />
          ) : (
            <LegacyLotEditBody key={lot.id} lot={lot} onClose={onClose} />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DeliveryLotLoader({
  lot,
  deliveryId,
  onClose,
}: {
  readonly lot: InventoryLot;
  readonly deliveryId: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations("products.expiry.editDialog");
  const deliveryQuery = useQuery({
    queryKey: queryKeys.deliveries.detail(deliveryId),
    queryFn: ({ signal }) => getDelivery(deliveryId, signal),
  });

  if (deliveryQuery.isPending) {
    return (
      <div className="space-y-3">
        <DialogHeader>
          <DialogTitle>
            {t("deliveryTitle", { number: lot.deliveryNumber ?? "" })}
          </DialogTitle>
        </DialogHeader>
        <QueryLoadingCard loadingLabel={t("loadingDelivery")} rows={3} />
      </div>
    );
  }

  if (deliveryQuery.error || !deliveryQuery.data) {
    return (
      <div className="space-y-4">
        <DialogHeader>
          <DialogTitle>
            {t("deliveryTitle", { number: lot.deliveryNumber ?? "" })}
          </DialogTitle>
        </DialogHeader>
        <ProblemAlert
          error={deliveryQuery.error ?? new Error(t("lineNotFound"))}
          showIcon
          title={t("saveErrorTitle")}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const targetItem = deliveryQuery.data.items.find((item) =>
    lot.deliveryItemId ? item.id === lot.deliveryItemId : item.lotId === lot.id,
  );

  if (!targetItem) {
    return (
      <div className="space-y-4">
        <DialogHeader>
          <DialogTitle>
            {t("deliveryTitle", { number: deliveryQuery.data.number })}
          </DialogTitle>
          <DialogDescription>{t("lineNotFound")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <DeliveryLotEditBody
      key={`${lot.id}:${deliveryQuery.data.updatedAt}`}
      delivery={deliveryQuery.data}
      item={targetItem}
      onClose={onClose}
    />
  );
}

function DeliveryLotEditBody({
  delivery,
  item,
  onClose,
}: {
  readonly delivery: DeliveryDetail;
  readonly item: DeliveryItem;
  readonly onClose: () => void;
}) {
  const t = useTranslations("products.expiry.editDialog");
  const toast = useToast();
  const queryClient = useQueryClient();

  const minQuantity = Math.max(1, item.consumedQuantity);
  const [quantity, setQuantity] = useState(item.quantity);
  const [qtyDraft, setQtyDraft] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState(item.expiresAt ?? "");
  const [unitPrice, setUnitPrice] = useState(item.unitPurchasePriceGross ?? "");
  const [updateVariantPurchasePrice, setUpdateVariantPurchasePrice] =
    useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: {
      readonly quantity: number;
      readonly expiresAt: string | null;
      readonly unitPurchasePriceGross: number | null;
      readonly updateVariantPurchasePrices: boolean;
    }) =>
      updateDelivery(delivery.id, {
        expectedUpdatedAt: delivery.updatedAt,
        updateVariantPurchasePrices: false,
        items: delivery.items.map((existing) =>
          existing.id === item.id
            ? {
                id: existing.id,
                variantId: existing.variantId,
                quantity: payload.quantity,
                expiresAt: payload.expiresAt,
                unitPurchasePriceGross: payload.unitPurchasePriceGross,
                currency: existing.currency,
                updateVariantPurchasePrice: payload.updateVariantPurchasePrices,
              }
            : {
                id: existing.id,
                variantId: existing.variantId,
                quantity: existing.quantity,
                expiresAt: existing.expiresAt,
                unitPurchasePriceGross:
                  existing.unitPurchasePriceGross !== null
                    ? Number(existing.unitPurchasePriceGross)
                    : null,
                currency: existing.currency,
              },
        ),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(
        queryKeys.deliveries.detail(delivery.id),
        updated,
      );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.deliveries.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      });
      toast.success(t("deliverySavedTitle", { number: updated.number }));
      onClose();
    },
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const parsedPrice = parseOptionalPrice(unitPrice);
    if (parsedPrice === "invalid") {
      setValidationError(t("invalidPrice"));
      return;
    }

    mutation.mutate({
      quantity: Math.max(minQuantity, quantity),
      expiresAt: expiresAt.trim() || null,
      unitPurchasePriceGross: parsedPrice,
      updateVariantPurchasePrices: updateVariantPurchasePrice,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <DialogHeader>
        <DialogTitle>
          {t("deliveryTitle", { number: delivery.number })}
        </DialogTitle>
        <DialogDescription>
          {item.productName}
          {item.variantName && item.variantName !== item.productName
            ? ` · ${item.variantName}`
            : ""}{" "}
          (<span className="font-mono">{item.sku}</span>)
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        {item.consumedQuantity > 0 ? (
          <Badge variant="secondary" className="tabular-nums">
            {t("consumedInfo", {
              consumed: item.consumedQuantity,
              remaining: item.remainingQuantity,
            })}
          </Badge>
        ) : null}

        {validationError ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {validationError}
          </div>
        ) : null}

        {mutation.error ? (
          <ProblemAlert
            error={mutation.error}
            showIcon
            title={t("saveErrorTitle")}
          />
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="lot-edit-qty" className="text-xs font-medium">
            {t("quantityLabel")}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9"
              disabled={quantity <= minQuantity}
              aria-label={t("decreaseQtyAria")}
              onClick={() =>
                setQuantity((prev) => Math.max(minQuantity, prev - 1))
              }
            >
              <Minus aria-hidden="true" className="size-3.5" />
            </Button>
            <Input
              id="lot-edit-qty"
              type="text"
              inputMode="numeric"
              value={qtyDraft ?? String(quantity)}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                const raw = event.target.value;
                if (!/^\d*$/.test(raw)) return;
                setQtyDraft(raw);
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed >= minQuantity) {
                  setQuantity(parsed);
                }
              }}
              onBlur={() => {
                const parsed = Number.parseInt(qtyDraft ?? "", 10);
                setQuantity(
                  Number.isFinite(parsed)
                    ? Math.max(minQuantity, parsed)
                    : minQuantity,
                );
                setQtyDraft(null);
              }}
              className="w-24 text-center tabular-nums"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9"
              aria-label={t("increaseQtyAria")}
              onClick={() => setQuantity((prev) => prev + 1)}
            >
              <Plus aria-hidden="true" className="size-3.5" />
            </Button>
            {item.consumedQuantity > 0 ? (
              <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                {t("minConsumedHint", { min: minQuantity })}
              </span>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="lot-edit-expiry" className="text-xs font-medium">
            {t("expiryLabel")}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              id="lot-edit-expiry"
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              className="flex-1"
            />
            {expiresAt ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground"
                aria-label={t("clearExpiryAria")}
                onClick={() => setExpiresAt("")}
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="lot-edit-price" className="text-xs font-medium">
            {t("unitPriceLabel", { currency: item.currency })}
          </label>
          <Input
            id="lot-edit-price"
            type="text"
            inputMode="decimal"
            value={unitPrice}
            onChange={(event) => setUnitPrice(event.target.value)}
            placeholder="0.00"
            className="w-36 text-right tabular-nums"
          />
        </div>

        <label className="flex cursor-pointer items-start gap-2 text-xs">
          <Checkbox
            checked={updateVariantPurchasePrice}
            onCheckedChange={(checked) =>
              setUpdateVariantPurchasePrice(checked === true)
            }
            className="mt-0.5"
          />
          <span className="text-muted-foreground">
            {t("updateVariantPrice")}
          </span>
        </label>

        <div className="border-t pt-3">
          <Link
            href={`/deliveries/${encodeURIComponent(delivery.id)}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            onClick={onClose}
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            <span>{t("openFullDelivery", { number: delivery.number })}</span>
          </Link>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={mutation.isPending}
          onClick={onClose}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : null}
          <span>{mutation.isPending ? t("saving") : t("save")}</span>
        </Button>
      </DialogFooter>
    </form>
  );
}

function LegacyLotEditBody({
  lot,
  onClose,
}: {
  readonly lot: InventoryLot;
  readonly onClose: () => void;
}) {
  const t = useTranslations("products.expiry.editDialog");
  const toast = useToast();
  const queryClient = useQueryClient();
  const [expiresAt, setExpiresAt] = useState(lot.expiresAt ?? "");

  const mutation = useMutation({
    mutationFn: (nextExpiresAt: string | null) =>
      updateInventoryLot(lot.id, { expiresAt: nextExpiresAt }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      toast.success(t("legacySavedTitle"));
      onClose();
    },
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    mutation.mutate(expiresAt.trim() || null);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <DialogHeader>
        <DialogTitle>{t("legacyTitle")}</DialogTitle>
        <DialogDescription>{t("legacyDescription")}</DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        {mutation.error ? (
          <ProblemAlert
            error={mutation.error}
            showIcon
            title={t("saveErrorTitle")}
          />
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="legacy-lot-expiry" className="text-xs font-medium">
            {t("expiryLabel")}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              id="legacy-lot-expiry"
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              className="flex-1"
            />
            {expiresAt ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground"
                aria-label={t("clearExpiryAria")}
                onClick={() => setExpiresAt("")}
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={mutation.isPending}
          onClick={onClose}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : null}
          <span>{mutation.isPending ? t("saving") : t("save")}</span>
        </Button>
      </DialogFooter>
    </form>
  );
}
