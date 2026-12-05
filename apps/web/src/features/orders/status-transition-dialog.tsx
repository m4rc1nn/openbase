"use client";

import { useState } from "react";
import Link from "next/link";
import {
  OrderStatus,
  PaymentStatus,
  parseOrderMarketplaceConflict,
  type OrderSummary,
} from "@openbase/contracts";
import { AlertOctagon, AlertTriangle, PackageCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  readonly targetOrders?: readonly OrderSummary[];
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
  targetOrders = [],
  isPending,
  error,
  onConfirm,
}: StatusTransitionDialogProps) {
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const [reason, setReason] = useState("");
  const [ackNoShipment, setAckNoShipment] = useState(false);
  const [ackConflict, setAckConflict] = useState(false);

  const destructive = isDestructiveTransition(targetStatus);
  const statusLabel = targetStatus ? tOrders(`status.${targetStatus}`) : "";

  const singleOrder = targetOrders.length === 1 ? targetOrders[0] : undefined;

  const hasUnpaidWarning =
    targetStatus === OrderStatus.PAID &&
    targetOrders.some((o) => o.paymentStatus === PaymentStatus.UNPAID);

  const hasNoShipmentWarning =
    targetStatus === OrderStatus.DISPATCHED &&
    targetOrders.some((o) => !o.shipment);

  const hasConflictWarning =
    (targetStatus === OrderStatus.PACKED ||
      targetStatus === OrderStatus.DISPATCHED) &&
    targetOrders.some((o) =>
      Boolean(parseOrderMarketplaceConflict(o.metadata)),
    );

  const requiresAck =
    (hasNoShipmentWarning && !ackNoShipment) ||
    (hasConflictWarning && !ackConflict);

  const title =
    orderCount > 1
      ? tOrders("dialog.titleBatch", { count: orderCount, status: statusLabel })
      : orderLabel
        ? tOrders("dialog.titleSingle", {
            orderLabel,
            status: statusLabel,
          })
        : tOrders("dialog.titleSingleUnnamed", { status: statusLabel });

  const description =
    targetStatus === OrderStatus.RETURNED
      ? orderCount > 1
        ? tOrders("dialog.descReturnedBatch", { count: orderCount })
        : tOrders("dialog.descReturnedSingle")
      : targetStatus === OrderStatus.CANCELLED
        ? orderCount > 1
          ? tOrders("dialog.descCancelledBatch", { count: orderCount })
          : tOrders("dialog.descCancelledSingle")
        : destructive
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
      setAckNoShipment(false);
      setAckConflict(false);
    }
    onOpenChange(nextOpen);
  };

  const handleConfirm = () => {
    if (requiresAck) {
      return;
    }
    const trimmed = reason.trim();
    onConfirm(trimmed.length > 0 ? trimmed : undefined);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {destructive || hasConflictWarning ? (
              <AlertTriangle
                aria-hidden="true"
                className="size-4 shrink-0 text-destructive"
              />
            ) : null}
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {hasConflictWarning ? (
          <div
            role="alert"
            className="space-y-2.5 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertOctagon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  {tOrders("dialog.warningConflictTitle")}
                </p>
                <p>{tOrders("dialog.warningConflictDescription")}</p>
              </div>
            </div>
            <label className="flex cursor-pointer items-start gap-2 font-medium text-foreground">
              <Checkbox
                checked={ackConflict}
                onCheckedChange={(checked) => setAckConflict(Boolean(checked))}
                disabled={isPending}
                className="mt-0.5"
              />
              <span>{tOrders("dialog.warningConflictAck")}</span>
            </label>
          </div>
        ) : null}

        {hasUnpaidWarning ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <div className="space-y-1">
              <p className="font-semibold">
                {tOrders("dialog.warningUnpaidTitle")}
              </p>
              <p>{tOrders("dialog.warningUnpaidDescription")}</p>
            </div>
          </div>
        ) : null}

        {hasNoShipmentWarning ? (
          <div
            role="alert"
            className="space-y-2.5 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  {tOrders("dialog.warningNoShipmentTitle")}
                </p>
                <p>{tOrders("dialog.warningNoShipmentDescription")}</p>
              </div>
            </div>
            {singleOrder ? (
              <div>
                <Link
                  href={`/packing?orderId=${encodeURIComponent(singleOrder.id)}`}
                  onClick={() => handleOpenChange(false)}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <PackageCheck aria-hidden="true" className="size-3.5" />
                  <span>{tOrders("dialog.warningNoShipmentGoToPacking")}</span>
                </Link>
              </div>
            ) : null}
            <label className="flex cursor-pointer items-start gap-2 font-medium text-foreground">
              <Checkbox
                checked={ackNoShipment}
                onCheckedChange={(checked) =>
                  setAckNoShipment(Boolean(checked))
                }
                disabled={isPending}
                className="mt-0.5"
              />
              <span>{tOrders("dialog.warningNoShipmentAck")}</span>
            </label>
          </div>
        ) : null}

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
            maxLength={500}
            disabled={isPending}
          />
        </div>

        {error ? (
          <ProblemAlert
            error={error}
            title={
              isApiProblemError(error)
                ? error.title
                : tOrders("dialog.errorTitle")
            }
          />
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
            disabled={isPending || !targetStatus || requiresAck}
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
