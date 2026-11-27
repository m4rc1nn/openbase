"use client";

import { useState } from "react";
import {
  OrderStatus,
  canTransitionOrderStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import {
  AlertCircle,
  CheckCircle2,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";
import {
  computePackingProgress,
  parseQuantityInputString,
  validatePackedQuantity,
  type PackedQuantitiesMap,
} from "./packing-state";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";

function omitRecordKey(
  record: Readonly<Record<string, string>>,
  keyToOmit: string,
): Readonly<Record<string, string>> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key !== keyToOmit) {
      next[key] = value;
    }
  }
  return next;
}

export interface PackingWorkspaceProps {
  readonly detail: OrderDetailResponse;
  readonly packedByItemId: PackedQuantitiesMap;
  readonly soundEnabled: boolean;
  readonly isMarkingPacked: boolean;
  readonly markPackedError: Error | null;
  readonly onUpdateItemQuantity: (itemId: string, nextQuantity: number) => void;
  readonly onResetAllQuantities: () => void;
  readonly onMarkAsPacked: () => void;
}

export function PackingWorkspace({
  detail,
  packedByItemId,
  soundEnabled,
  isMarkingPacked,
  markPackedError,
  onUpdateItemQuantity,
  onResetAllQuantities,
  onMarkAsPacked,
}: PackingWorkspaceProps) {
  const tPacking = useTranslations("packing");
  const tOrders = useTranslations("orders");

  const [itemErrors, setItemErrors] = useState<
    Readonly<Record<string, string>>
  >({});
  const [draftInputs, setDraftInputs] = useState<
    Readonly<Record<string, string>>
  >({});

  const { order, items } = detail;
  const progress = computePackingProgress(items, packedByItemId);
  const canMarkPacked =
    canTransitionOrderStatus(order.status, OrderStatus.PACKED) &&
    progress.isComplete;

  const clearItemError = (itemId: string) => {
    setItemErrors((prev) =>
      itemId in prev ? omitRecordKey(prev, itemId) : prev,
    );
  };

  const setItemValidationError = (itemId: string, message: string) => {
    playPackingErrorSound(soundEnabled);
    setItemErrors((prev) => ({ ...prev, [itemId]: message }));
  };

  const applyQuantity = (
    itemId: string,
    nextQuantity: number,
    requiredQuantity: number,
  ) => {
    const check = validatePackedQuantity(nextQuantity, requiredQuantity);
    if (!check.valid) {
      const msg =
        check.reason === "over_packed"
          ? tPacking("workspace.overPackError", { required: requiredQuantity })
          : tPacking("workspace.invalidIntegerError");
      setItemValidationError(itemId, msg);
      return;
    }

    clearItemError(itemId);
    setDraftInputs((prev) =>
      itemId in prev ? omitRecordKey(prev, itemId) : prev,
    );
    onUpdateItemQuantity(itemId, check.value);
    playPackingConfirmSound(soundEnabled);
  };

  const handleManualInputChange = (
    itemId: string,
    rawValue: string,
    requiredQuantity: number,
  ) => {
    setDraftInputs((prev) => ({ ...prev, [itemId]: rawValue }));

    const parsed = parseQuantityInputString(rawValue, requiredQuantity);
    if (!parsed.valid) {
      const msg =
        parsed.reason === "over_packed"
          ? tPacking("workspace.overPackError", { required: requiredQuantity })
          : tPacking("workspace.invalidIntegerError");
      setItemValidationError(itemId, msg);
      return;
    }

    clearItemError(itemId);
    onUpdateItemQuantity(itemId, parsed.value);
    if (rawValue.trim().length > 0) {
      playPackingConfirmSound(soundEnabled);
    }
  };

  const handleResetItem = (itemId: string) => {
    clearItemError(itemId);
    setDraftInputs((prev) =>
      itemId in prev ? omitRecordKey(prev, itemId) : prev,
    );
    onUpdateItemQuantity(itemId, 0);
  };

  const handleResetAll = () => {
    setItemErrors({});
    setDraftInputs({});
    onResetAllQuantities();
  };

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="font-mono text-lg">
                {order.externalOrderId}
              </CardTitle>
              <StatusBadge
                label={tOrders(`status.${order.status}`)}
                tone={mapOrderStatusTone(order.status)}
              />
            </div>
            <CardDescription>
              {order.customerName} ({order.customerEmail})
              {order.pickupPointId ? (
                <span className="ml-2 inline-flex items-center gap-1 font-mono text-xs text-foreground">
                  <MapPin aria-hidden="true" className="size-3" />
                  {order.pickupPointId}
                </span>
              ) : null}
            </CardDescription>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleResetAll}
            disabled={
              progress.packedUnits === 0 && Object.keys(itemErrors).length === 0
            }
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            <span>{tPacking("workspace.resetAll")}</span>
          </Button>
        </div>

        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              {tPacking("workspace.progressLabel")}:{" "}
              <span className="tabular-nums">
                {tPacking("workspace.progressUnits", {
                  packed: progress.packedUnits,
                  required: progress.requiredUnits,
                })}
              </span>
            </span>
            <span className="text-muted-foreground tabular-nums">
              {tPacking("workspace.progressItems", {
                completed: progress.completedItems,
                total: progress.totalItems,
              })}
            </span>
          </div>
          <progress
            value={progress.packedUnits}
            max={Math.max(1, progress.requiredUnits)}
            aria-label={tPacking("workspace.progressLabel")}
            className="h-2 w-full overflow-hidden rounded-full accent-primary"
          />
          <div className="flex items-center gap-1.5 text-xs">
            {progress.isComplete ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 aria-hidden="true" className="size-3.5" />
                {tPacking("workspace.completeBadge")}
              </span>
            ) : (
              <span className="text-muted-foreground">
                {tPacking("workspace.incompleteBadge")}
              </span>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tPacking("workspace.noItems")}
          </p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const packed = packedByItemId[item.id] ?? 0;
              const isItemDone = packed === item.quantity;
              const errorText = itemErrors[item.id];
              const inputValue =
                item.id in draftInputs
                  ? (draftInputs[item.id] ?? "")
                  : String(packed);
              const inputId = `pack-qty-${item.id}`;
              const errorId = `pack-err-${item.id}`;

              return (
                <li
                  key={item.id}
                  className={cn(
                    "rounded-lg border p-3 transition-colors",
                    errorText
                      ? "border-destructive/60 bg-destructive/5"
                      : isItemDone
                        ? "border-emerald-500/40 bg-emerald-500/5"
                        : "bg-card",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">
                          {item.name}
                        </span>
                        <StatusBadge
                          label={
                            isItemDone
                              ? tPacking("workspace.itemComplete")
                              : tPacking("workspace.itemIncomplete", {
                                  remaining: item.quantity - packed,
                                })
                          }
                          tone={isItemDone ? "success" : "warning"}
                        />
                      </div>
                      <div className="flex flex-wrap gap-3 font-mono text-xs text-muted-foreground">
                        <span>SKU: {item.sku}</span>
                        {item.ean ? <span>EAN: {item.ean}</span> : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        onClick={() =>
                          applyQuantity(item.id, packed - 1, item.quantity)
                        }
                        aria-label={tPacking("workspace.decrementItem", {
                          name: item.name,
                        })}
                      >
                        <Minus aria-hidden="true" className="size-3.5" />
                      </Button>

                      <div className="flex items-center gap-1.5">
                        <label htmlFor={inputId} className="sr-only">
                          {tPacking("workspace.quantityInputLabel", {
                            name: item.name,
                          })}
                        </label>
                        <Input
                          id={inputId}
                          name={inputId}
                          type="text"
                          inputMode="numeric"
                          value={inputValue}
                          onChange={(event) =>
                            handleManualInputChange(
                              item.id,
                              event.target.value,
                              item.quantity,
                            )
                          }
                          onBlur={() => {
                            if (!errorText) {
                              setDraftInputs((prev) =>
                                item.id in prev
                                  ? omitRecordKey(prev, item.id)
                                  : prev,
                              );
                            }
                          }}
                          aria-invalid={errorText ? "true" : "false"}
                          aria-describedby={errorText ? errorId : undefined}
                          className="h-8 w-16 text-center font-mono tabular-nums"
                        />
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {tPacking("workspace.requiredUnits", {
                            required: item.quantity,
                          })}
                        </span>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        onClick={() =>
                          applyQuantity(item.id, packed + 1, item.quantity)
                        }
                        aria-label={tPacking("workspace.incrementItem", {
                          name: item.name,
                        })}
                      >
                        <Plus aria-hidden="true" className="size-3.5" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => handleResetItem(item.id)}
                        disabled={packed === 0 && !errorText}
                      >
                        {tPacking("workspace.resetItem")}
                      </Button>
                    </div>
                  </div>

                  {errorText ? (
                    <p
                      id={errorId}
                      role="alert"
                      className="mt-2 flex items-center gap-1.5 text-xs text-destructive"
                    >
                      <AlertCircle
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                      />
                      <span>{errorText}</span>
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        <Separator />

        {markPackedError ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            {isApiProblemError(markPackedError)
              ? (markPackedError.detail ?? markPackedError.title)
              : markPackedError.message}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {order.status === OrderStatus.PAID ? (
            <>
              <p className="text-xs text-muted-foreground">
                {tPacking("workspace.markPackedHint")}
              </p>
              <Button
                type="button"
                disabled={!canMarkPacked || isMarkingPacked}
                onClick={onMarkAsPacked}
              >
                {isMarkingPacked
                  ? tPacking("workspace.markingPacked")
                  : tPacking("workspace.markPackedButton")}
              </Button>
            </>
          ) : order.status === OrderStatus.PACKED ? (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {tPacking("workspace.alreadyPackedHint")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {tPacking("workspace.alreadyDispatchedHint")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
