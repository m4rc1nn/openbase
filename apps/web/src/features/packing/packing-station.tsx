"use client";

import { useState } from "react";
import { OrderStatus } from "@openbase/contracts";
import { AlertCircle, PackageCheck, Volume2, VolumeX } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/openbase/empty-state";
import { isApiProblemError } from "@/lib/api/errors";
import { useUiStore } from "@/stores/ui-store";
import { PackingQueue } from "./packing-queue";
import {
  computePackingProgress,
  type PackedQuantitiesMap,
} from "./packing-state";
import { PackingWorkspace } from "./packing-workspace";
import { ShipmentDispatchPanel } from "./shipment-dispatch-panel";
import {
  useOrderDetailQuery,
  useUpdateOrderStatusMutation,
} from "./use-packing-queries";

export function PackingStation() {
  const t = useTranslations("packing");
  const soundEnabled = useUiStore((state) => state.soundEnabled);
  const toggleSoundEnabled = useUiStore((state) => state.toggleSoundEnabled);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [packedByOrderId, setPackedByOrderId] = useState<
    Readonly<Record<string, PackedQuantitiesMap>>
  >({});

  const detailQuery = useOrderDetailQuery(selectedOrderId);
  const statusMutation = useUpdateOrderStatusMutation();

  const currentPackedMap: PackedQuantitiesMap = selectedOrderId
    ? (packedByOrderId[selectedOrderId] ?? {})
    : {};

  const handleSelectOrder = (orderId: string) => {
    statusMutation.reset();
    setSelectedOrderId(orderId);
  };

  const handleUpdateItemQuantity = (itemId: string, nextQuantity: number) => {
    if (!selectedOrderId) {
      return;
    }
    setPackedByOrderId((prev) => ({
      ...prev,
      [selectedOrderId]: {
        ...(prev[selectedOrderId] ?? {}),
        [itemId]: nextQuantity,
      },
    }));
  };

  const handleResetAllQuantities = () => {
    if (!selectedOrderId) {
      return;
    }
    setPackedByOrderId((prev) => ({
      ...prev,
      [selectedOrderId]: {},
    }));
  };

  const handleMarkAsPacked = () => {
    if (!selectedOrderId) {
      return;
    }
    statusMutation.mutate({
      orderId: selectedOrderId,
      payload: {
        status: OrderStatus.PACKED,
        reason: "Verified all line items at packing station",
      },
    });
  };

  const progress = detailQuery.data
    ? computePackingProgress(detailQuery.data.items, currentPackedMap)
    : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={soundEnabled}
          aria-label={t("toggleSound")}
          onClick={toggleSoundEnabled}
        >
          {soundEnabled ? (
            <Volume2 aria-hidden="true" className="size-4" />
          ) : (
            <VolumeX
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          )}
          <span>{soundEnabled ? t("soundOn") : t("soundOff")}</span>
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <PackingQueue
          selectedOrderId={selectedOrderId}
          onSelectOrder={handleSelectOrder}
        />

        <div className="space-y-6">
          {!selectedOrderId ? (
            <EmptyState
              icon={<PackageCheck className="size-5" />}
              title={t("workspace.noOrderTitle")}
              description={t("workspace.noOrderDescription")}
            />
          ) : detailQuery.isPending ? (
            <div aria-busy="true" className="space-y-4">
              <span className="sr-only">{t("workspace.loadingOrder")}</span>
              <Skeleton className="h-56 w-full rounded-xl" />
              <Skeleton className="h-48 w-full rounded-xl" />
            </div>
          ) : detailQuery.error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
            >
              <AlertCircle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div>
                <p className="font-medium">{t("workspace.orderErrorTitle")}</p>
                <p className="mt-1 text-xs">
                  {isApiProblemError(detailQuery.error)
                    ? (detailQuery.error.detail ?? detailQuery.error.title)
                    : detailQuery.error.message}
                </p>
              </div>
            </div>
          ) : detailQuery.data ? (
            <>
              <PackingWorkspace
                key={detailQuery.data.order.id}
                detail={detailQuery.data}
                packedByItemId={currentPackedMap}
                soundEnabled={soundEnabled}
                isMarkingPacked={statusMutation.isPending}
                markPackedError={statusMutation.error}
                onUpdateItemQuantity={handleUpdateItemQuantity}
                onResetAllQuantities={handleResetAllQuantities}
                onMarkAsPacked={handleMarkAsPacked}
              />

              <ShipmentDispatchPanel
                key={`dispatch-${detailQuery.data.order.id}`}
                detail={detailQuery.data}
                isPackingComplete={Boolean(progress?.isComplete)}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
