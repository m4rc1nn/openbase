"use client";

import { useState } from "react";
import { OrderStatus } from "@openbase/contracts";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { isApiProblemError } from "@/lib/api/errors";

function isDestructiveTransition(status: OrderStatus | null): boolean {
  return status === OrderStatus.CANCELLED || status === OrderStatus.RETURNED;
}

export interface StatusTransitionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly targetStatus: OrderStatus | null;
  readonly orderCount: number;
  readonly orderLabel?: string;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onConfirm: (reason?: string) => void;
}

export function StatusTransitionDialog({
  open,
  onOpenChange,
  targetStatus,
  orderCount,
  orderLabel,
  isPending,
  error,
  onConfirm,
}: StatusTransitionDialogProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const [reason, setReason] = useState("");

  const destructive = isDestructiveTransition(targetStatus);
  const statusLabel = targetStatus ? tOrders(`status.${targetStatus}`) : "";

  const title =
    orderCount > 1
      ? tOrders("dialog.titleBatch", { count: orderCount, status: statusLabel })
      : orderLabel
        ? tOrders("dialog.titleSingle", {
            orderLabel,
            status: statusLabel,
          })
        : tOrders("dialog.titleSingleUnnamed", { status: statusLabel });

  const description = destructive
    ? orderCount > 1
      ? tOrders("dialog.descDestructiveBatch", {
          count: orderCount,
          status: statusLabel,
        })
      : tOrders("dialog.descDestructiveSingle", { status: statusLabel })
    : orderCount > 1
      ? tOrders("dialog.descStandardBatch", {
          count: orderCount,
          status: statusLabel,
        })
      : tOrders("dialog.descStandardSingle", { status: statusLabel });

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setReason("");
    }
    onOpenChange(nextOpen);
  };

  const handleConfirm = () => {
    const trimmed = reason.trim();
    onConfirm(trimmed.length > 0 ? trimmed : undefined);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {destructive ? (
              <AlertTriangle
                aria-hidden="true"
                className="size-4 shrink-0 text-destructive"
              />
            ) : null}
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label
            htmlFor="order-transition-reason"
            className="block text-sm font-medium text-foreground"
          >
            {tOrders("dialog.reasonLabel")}{" "}
            <span className="font-normal text-muted-foreground">
              (
              {destructive
                ? tOrders("dialog.reasonRecommended")
                : tOrders("dialog.reasonOptional")}
              )
            </span>
          </label>
          <Textarea
            id="order-transition-reason"
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              destructive
                ? tOrders("dialog.reasonPlaceholderDestructive")
                : tOrders("dialog.reasonPlaceholderStandard")
            }
            autoComplete="off"
            autoFocus={!destructive}
            maxLength={500}
            disabled={isPending}
          />
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p className="font-medium">
              {isApiProblemError(error)
                ? error.title
                : tOrders("dialog.errorTitle")}
            </p>
            <p className="mt-1">
              {isApiProblemError(error)
                ? (error.detail ?? error.message)
                : error.message}
            </p>
            {isApiProblemError(error) && error.correlationId ? (
              <p className="mt-1 font-mono opacity-80">
                {tCommon("correlationId", { id: error.correlationId })}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={isPending}
            autoFocus={destructive}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            onClick={handleConfirm}
            disabled={isPending || !targetStatus}
          >
            {isPending
              ? tOrders("dialog.updating")
              : tOrders("dialog.confirm", { status: statusLabel })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
