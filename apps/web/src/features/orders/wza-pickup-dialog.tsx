"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Address, WzaPickupTime } from "@openbase/contracts";
import { Loader2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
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
import { createWzaPickup, fetchWzaPickupProposals } from "@/lib/api/shipments";

export interface WzaPickupDialogProps {
  readonly open: boolean;
  readonly orderIds: readonly string[];
  readonly onOpenChange: (open: boolean) => void;
}

function formatPickupWindow(pt: WzaPickupTime, wholeDayLabel: string): string {
  if (pt.minTime && pt.maxTime) {
    return `${pt.date} (${pt.minTime} - ${pt.maxTime})`;
  }
  return `${pt.date} (${wholeDayLabel})`;
}

export function WzaPickupDialog({
  open,
  orderIds,
  onOpenChange,
}: WzaPickupDialogProps) {
  const t = useTranslations("orders.wzaPickup");
  const tCommon = useTranslations("common");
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
    enabled: open && orderIds.length > 0,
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
          onOpenChange(false);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!createPickupMutation.isPending) {
          if (!next) {
            setAddressDraft(null);
            setSubmittedAddress(undefined);
            setSelectedIndex(0);
            createPickupMutation.reset();
          }
          onOpenChange(next);
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Truck aria-hidden="true" className="size-4" />
            <span>{t("title")}</span>
          </DialogTitle>
          <DialogDescription>
            {t("description", { count: orderIds.length })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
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
                {pickupTimes.map((pt, idx) => (
                  <label
                    key={`${pt.date}-${pt.minTime ?? ""}-${pt.maxTime ?? ""}`}
                    className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-xs hover:bg-muted/30"
                  >
                    <input
                      type="radio"
                      name="wza-pickup-time"
                      checked={selectedIndex === idx}
                      onChange={() => setSelectedIndex(idx)}
                    />
                    <span>{formatPickupWindow(pt, t("wholeDay"))}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {effectiveAddress ? (
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-xs font-medium text-foreground">
                {t("addressOverrideToggle")} ({effectiveAddress.street}{" "}
                {effectiveAddress.buildingNumber}, {effectiveAddress.city})
              </summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Input
                  value={effectiveAddress.name}
                  placeholder={t("addressName")}
                  aria-label={t("addressName")}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      name: e.target.value,
                    })
                  }
                  className="sm:col-span-2"
                />
                <Input
                  value={effectiveAddress.street}
                  placeholder={t("addressStreet")}
                  aria-label={t("addressStreet")}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      street: e.target.value,
                    })
                  }
                />
                <Input
                  value={effectiveAddress.buildingNumber}
                  placeholder={t("addressBuilding")}
                  aria-label={t("addressBuilding")}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      buildingNumber: e.target.value,
                    })
                  }
                />
                <Input
                  value={effectiveAddress.postalCode}
                  placeholder={t("addressPostal")}
                  aria-label={t("addressPostal")}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      postalCode: e.target.value,
                    })
                  }
                />
                <Input
                  value={effectiveAddress.city}
                  placeholder={t("addressCity")}
                  aria-label={t("addressCity")}
                  onChange={(e) =>
                    setAddressDraft({
                      ...effectiveAddress,
                      city: e.target.value,
                    })
                  }
                />
                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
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
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={createPickupMutation.isPending}
            onClick={() => onOpenChange(false)}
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
      </DialogContent>
    </Dialog>
  );
}
