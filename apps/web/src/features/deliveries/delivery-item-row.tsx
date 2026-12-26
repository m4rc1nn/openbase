"use client";

import { CalendarPlus, Minus, Plus, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import {
  parseOptionalPriceInput,
  type DeliveryLineDraft,
} from "./delivery-items-helpers";

export interface DeliveryItemRowProps {
  readonly line: DeliveryLineDraft;
  readonly isEditMode: boolean;
  readonly isReceiveMode: boolean;
  readonly disabled: boolean;
  readonly isLocked: boolean;
  readonly onUpdate: (
    localKey: string,
    patch: Partial<DeliveryLineDraft>,
  ) => void;
  readonly onDuplicate: (line: DeliveryLineDraft) => void;
  readonly onRemove: (line: DeliveryLineDraft) => void;
}

export function DeliveryItemRow({
  line,
  isEditMode,
  isReceiveMode,
  disabled,
  isLocked,
  onUpdate,
  onDuplicate,
  onRemove,
}: DeliveryItemRowProps) {
  const t = useTranslations("deliveries");
  const locale = useLocale();

  const minQty = Math.max(1, line.consumedQuantity);
  const isRemoveBlocked = line.consumedQuantity > 0;
  const parsedPrice = parseOptionalPriceInput(line.unitPurchasePriceGross);
  const lineSubtotal =
    parsedPrice !== null && parsedPrice !== "invalid"
      ? ((Math.round(parsedPrice * 100) * line.quantity) / 100).toFixed(2)
      : null;
  const displayLabel =
    line.variantName && line.variantName !== line.productName
      ? `${line.productName} · ${line.variantName}`
      : line.productName;
  const deltaFromInitial =
    (isEditMode || isReceiveMode) && line.initialQuantity !== undefined
      ? line.quantity - line.initialQuantity
      : null;

  return (
    <tr className="align-middle">
      <td className="px-4 py-3">
        <div className="flex min-w-[220px] items-center gap-3">
          <EntityThumbnail src={line.imageUrl} alt={displayLabel} size="sm" />
          <div className="min-w-0 space-y-0.5">
            <div className="truncate text-sm font-medium text-foreground">
              {displayLabel}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span translate="no" className="font-mono">
                {line.sku}
              </span>
              <Badge
                variant="secondary"
                className="px-1.5 py-0 text-[10px] font-normal tabular-nums"
              >
                {t("line.currentStock", {
                  count: line.currentOnHand,
                })}
              </Badge>
              {isReceiveMode && line.initialQuantity !== undefined ? (
                <Badge
                  variant="outline"
                  className="px-1.5 py-0 text-[10px] font-normal text-blue-700 tabular-nums dark:text-blue-300"
                >
                  {t("line.plannedQtyHint", {
                    qty: line.initialQuantity,
                  })}
                </Badge>
              ) : null}
              {line.consumedQuantity > 0 ? (
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0 text-[10px] tabular-nums"
                >
                  {t("line.consumedHint", {
                    consumed: line.consumedQuantity,
                    remaining: line.remainingQuantity,
                  })}
                </Badge>
              ) : null}
              {deltaFromInitial !== null && deltaFromInitial !== 0 ? (
                <Badge
                  variant="outline"
                  className={cn(
                    "px-1.5 py-0 text-[10px] tabular-nums",
                    deltaFromInitial > 0
                      ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/40 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {deltaFromInitial > 0
                    ? `+${deltaFromInitial}`
                    : deltaFromInitial}
                </Badge>
              ) : null}
            </div>
          </div>
        </div>
      </td>

      <td className="px-3 py-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label={t("line.decreaseQtyAria", {
                name: displayLabel,
              })}
              disabled={disabled || line.quantity <= minQty}
              onClick={() =>
                onUpdate(line.localKey, {
                  quantity: Math.max(minQty, line.quantity - 1),
                })
              }
            >
              <Minus aria-hidden="true" className="size-3.5" />
            </Button>
            <Input
              id={`delivery-line-qty-${line.localKey}`}
              type="number"
              min={minQty}
              value={line.quantity}
              disabled={disabled}
              aria-label={t("line.quantityAria", {
                name: displayLabel,
                sku: line.sku,
              })}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10);
                onUpdate(line.localKey, {
                  quantity: Number.isFinite(parsed)
                    ? Math.max(minQty, parsed)
                    : minQty,
                });
              }}
              className="h-8 w-16 text-center text-sm tabular-nums"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label={t("line.increaseQtyAria", {
                name: displayLabel,
              })}
              disabled={disabled}
              onClick={() =>
                onUpdate(line.localKey, {
                  quantity: line.quantity + 1,
                })
              }
            >
              <Plus aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
          {line.consumedQuantity > 0 ? (
            <span className="block text-[10px] text-muted-foreground tabular-nums">
              {t("line.minConsumedHint", { min: minQty })}
            </span>
          ) : null}
        </div>
      </td>

      <td className="px-3 py-3">
        <div className="flex items-center gap-1">
          <Input
            id={`delivery-line-expiry-${line.localKey}`}
            type="date"
            value={line.expiresAt}
            disabled={disabled}
            placeholder={t("line.optionalExpiry")}
            aria-label={t("line.expiryAria", {
              name: displayLabel,
              sku: line.sku,
            })}
            onChange={(event) =>
              onUpdate(line.localKey, {
                expiresAt: event.target.value,
              })
            }
            className="h-8 w-36 text-xs"
          />
          {line.expiresAt ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground"
              disabled={disabled}
              aria-label={t("line.clearExpiryAria", {
                name: displayLabel,
              })}
              onClick={() => onUpdate(line.localKey, { expiresAt: "" })}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </td>

      <td className="px-3 py-3">
        <div className="flex items-center gap-1.5">
          <Input
            id={`delivery-line-price-${line.localKey}`}
            type="text"
            inputMode="decimal"
            value={line.unitPurchasePriceGross}
            disabled={disabled}
            aria-label={t("line.unitPriceAria", {
              name: displayLabel,
              sku: line.sku,
              currency: line.currency,
            })}
            onChange={(event) =>
              onUpdate(line.localKey, {
                unitPurchasePriceGross: event.target.value,
              })
            }
            placeholder="0.00"
            className={cn(
              "h-8 w-24 text-right text-xs tabular-nums",
              parsedPrice === "invalid" && "border-destructive",
            )}
          />
          <span className="text-[11px] font-medium text-muted-foreground">
            {line.currency}
          </span>
        </div>
      </td>

      <td className="px-3 py-3 text-right text-sm font-medium whitespace-nowrap tabular-nums">
        {lineSubtotal !== null
          ? formatMoney(lineSubtotal, line.currency, locale)
          : "—"}
      </td>

      <td className="px-3 py-3">
        <div className="flex items-center justify-end gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            title={t("line.duplicateForExpiry")}
            aria-label={t("line.duplicateForExpiry")}
            disabled={isLocked}
            onClick={() => onDuplicate(line)}
          >
            <CalendarPlus aria-hidden="true" className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-destructive"
            title={
              isRemoveBlocked
                ? t("line.removeDisabledConsumed", {
                    count: line.consumedQuantity,
                  })
                : t("line.removeLine")
            }
            aria-label={t("line.removeLine")}
            disabled={disabled || isRemoveBlocked}
            onClick={() => onRemove(line)}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </td>
    </tr>
  );
}
