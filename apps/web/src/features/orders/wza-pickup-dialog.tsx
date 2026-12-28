"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Address, WzaPickupTime } from "@openbase/contracts";
import { Loader2, Truck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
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
import { createWzaPickup, fetchWzaPickupProposals } from "@/lib/api/shipments";
import { cn } from "@/lib/utils";

export interface WzaPickupDialogProps {
  readonly open: boolean;
  readonly orderIds: readonly string[];
  readonly onOpenChange: (open: boolean) => void;
}

function formatPickupWindow(
  pt: WzaPickupTime,
  wholeDayLabel: string,
  locale: string,
): string {
  let formattedDate = pt.date;
  const parsed = new Date(`${pt.date}T12:00:00`);
  if (!Number.isNaN(parsed.getTime())) {
    formattedDate = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(parsed);
  }
  if (pt.minTime && pt.maxTime) {
    return `${formattedDate} · ${pt.minTime}–${pt.maxTime}`;
  }
  return `${formattedDate} · ${wholeDayLabel}`;
}

function WzaPickupDialogBody({
  orderIds,
  onClose,
}: {
  readonly orderIds: readonly string[];
  readonly onClose: () => void;
}) {
  const t = useTranslations("orders.wzaPickup");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [addressDraft, setAddressDraft] = useState<Address | null>(null);
  const [submittedAddress, setSubmittedAddress] = useState<Address | undefined>(
    undefined,
  );

  const proposalsQuery = useQuery({
    queryKey: [
      "shipments",
      "wzaPickupProposals",
      orderIds.join(","),
      submittedAddress ?? null,
    ],
    queryFn: ({ signal }) =>
      fetchWzaPickupProposals(
        {
          orderIds: [...orderIds],
          ...(submittedAddress ? { address: submittedAddress } : {}),
        },
        signal,
      ),
    enabled: orderIds.length > 0,
    retry: false,
  });

  const createPickupMutation = useMutation({
    mutationFn: createWzaPickup,
  });

  const proposals = proposalsQuery.data;
  const pickupTimes = proposals?.pickupTimes ?? [];
  const effectiveAddress = addressDraft ?? proposals?.address ?? null;
  const selectedPickupTime = pickupTimes[selectedIndex] ?? pickupTimes[0];

  const handleConfirm = () => {
    if (!selectedPickupTime || createPickupMutation.isPending) {
      return;
    }
    createPickupMutation.mutate(
      {
        orderIds: [...orderIds],
        pickupTime: selectedPickupTime,
        ...(effectiveAddress ? { address: effectiveAddress } : {}),
      },
      {
        onSuccess: (res) => {
          toast.success(
            t("successTitle"),
            t("successDescription", {
              pickupId: res.pickupId ?? res.commandId,
              date: selectedPickupTime.date,
            }),
          );
          onClose();
        },
      },
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Truck aria-hidden="true" className="size-4" />
          <span>{t("title")}</span>
        </DialogTitle>
        <DialogDescription>
          {t("description", { count: orderIds.length })}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-4">
        {proposalsQuery.isPending ? (
          <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            <span>{t("loadingProposals")}</span>
          </div>
        ) : null}

        {proposalsQuery.error ? (
          <ProblemAlert error={proposalsQuery.error} operationKind="read" />
        ) : null}

        {!proposalsQuery.isPending &&
        !proposalsQuery.error &&
        pickupTimes.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
            {t("noProposals")}
          </p>
        ) : null}

        {pickupTimes.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-foreground">
              {t("selectTimeHeading")}
            </p>
            <div className="space-y-1.5">
              {pickupTimes.map((pt, idx) => {
                const isSelected = selectedIndex === idx;
                return (
                  <label
                    key={`${pt.date}-${pt.minTime ?? ""}-${pt.maxTime ?? ""}`}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
                      isSelected
                        ? "border-primary bg-primary/5 font-medium text-foreground"
                        : "hover:bg-muted/30",
                    )}
                  >
                    <input
                      type="radio"
                      name="wza-pickup-time"
                      checked={isSelected}
                      onChange={() => setSelectedIndex(idx)}
                      className="size-4 accent-primary"
                    />
                    <span className="tabular-nums">
                      {formatPickupWindow(pt, t("wholeDay"), locale)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        {effectiveAddress ? (
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-xs font-medium text-foreground">
              {t("addressOverrideToggle")} ({effectiveAddress.street}{" "}
              {effectiveAddress.buildingNumber}, {effectiveAddress.city})
            </summary>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="wza-pickup-name"
                  className="text-xs font-medium text-foreground"
                >
                  {t("addressName")}
                </label>
                <Input
                  id="wza-pickup-name"
                  value={effectiveAddress.name}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      name: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="wza-pickup-street"
                  className="text-xs font-medium text-foreground"
                >
                  {t("addressStreet")}
                </label>
                <Input
                  id="wza-pickup-street"
                  value={effectiveAddress.street}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      street: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="wza-pickup-building"
                  className="text-xs font-medium text-foreground"
                >
                  {t("addressBuilding")}
                </label>
                <Input
                  id="wza-pickup-building"
                  value={effectiveAddress.buildingNumber}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      buildingNumber: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="wza-pickup-postal"
                  className="text-xs font-medium text-foreground"
                >
                  {t("addressPostal")}
                </label>
                <Input
                  id="wza-pickup-postal"
                  value={effectiveAddress.postalCode}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      postalCode: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="wza-pickup-city"
                  className="text-xs font-medium text-foreground"
                >
                  {t("addressCity")}
                </label>
                <Input
                  id="wza-pickup-city"
                  value={effectiveAddress.city}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      city: e.target.value,
                    })
                  }
                />
              </div>
              <div className="sm:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={proposalsQuery.isFetching}
                  onClick={() => {
                    setSelectedIndex(0);
                    setSubmittedAddress(effectiveAddress);
                  }}
                >
                  {t("refreshProposalsButton")}
                </Button>
              </div>
            </div>
          </details>
        ) : null}

        {createPickupMutation.error ? (
          <ProblemAlert
            error={createPickupMutation.error}
            operationKind="dispatch"
          />
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={createPickupMutation.isPending}
          onClick={onClose}
        >
          {tCommon("cancel")}
        </Button>
        <Button
          type="button"
          disabled={
            !selectedPickupTime ||
            createPickupMutation.isPending ||
            proposalsQuery.isPending
          }
          onClick={handleConfirm}
        >
          {createPickupMutation.isPending
            ? t("submitting")
            : t("confirmButton")}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function WzaPickupDialog({
  open,
  orderIds,
  onOpenChange,
}: WzaPickupDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent layout="sticky" className="sm:max-w-lg">
        {/* Mount body only when open so address overrides and selection reset cleanly. */}
        {open ? (
          <WzaPickupDialogBody
            key={orderIds.join(",")}
            orderIds={orderIds}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
