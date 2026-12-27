"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { OrderStatus } from "@openbase/contracts";
import { PackageCheck, Volume2, VolumeX } from "lucide-react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUiStore } from "@/stores/ui-store";
import { PackingQueue } from "./packing-queue";
import { PackingWorkspace } from "./packing-workspace";
import { ShipmentDispatchPanel } from "./shipment-dispatch-panel";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";
import {
  useIntegrationSummariesQuery,
  useOrderDetailQuery,
  usePackableOrdersQuery,
  useUpdateOrderStatusMutation,
} from "./use-packing-queries";

export function PackingStation() {
  const t = useTranslations("packing");
  const soundEnabled = useUiStore((state) => state.soundEnabled);
  const toggleSoundEnabled = useUiStore((state) => state.toggleSoundEnabled);
  const router = useRouter();
  const pathname = usePathname() ?? "/packing";
  const searchParams = useSearchParams();
  const urlOrderId = searchParams?.get("orderId")?.trim() || null;

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(
    urlOrderId,
  );
  const activeOrderId = urlOrderId ?? selectedOrderId;

  const detailQuery = useOrderDetailQuery(activeOrderId);
  const packableOrdersQuery = usePackableOrdersQuery();
  const integrationsQuery = useIntegrationSummariesQuery();
  const statusMutation = useUpdateOrderStatusMutation();

  const nextOrder = (() => {
    const queue = packableOrdersQuery.orders;
    if (queue.length === 0) return undefined;
    const isUnfinished = (item: (typeof queue)[number]) =>
      item.status === OrderStatus.PAID || !item.shipment?.hasLabel;
    const activeIndex = activeOrderId
      ? queue.findIndex((item) => item.id === activeOrderId)
      : -1;
    if (activeIndex >= 0) {
      const nextUnfinishedAfter = queue
        .slice(activeIndex + 1)
        .find(isUnfinished);
      if (nextUnfinishedAfter) return nextUnfinishedAfter;
      const unfinishedBefore = queue.slice(0, activeIndex).find(isUnfinished);
      if (unfinishedBefore) return unfinishedBefore;
      return queue[activeIndex + 1];
    }
    return queue.find(isUnfinished) ?? queue[0];
  })();

  const sourceIntegrationName = detailQuery.data
    ? (integrationsQuery.data?.data ?? []).find(
        (item) => item.id === detailQuery.data.order.integrationId,
      )?.name
    : undefined;

  const handleSelectOrder = (orderId: string) => {
    statusMutation.reset();
    setSelectedOrderId(orderId);
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    next.set("orderId", orderId);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const handleMarkAsPacked = () => {
    if (!activeOrderId) {
      return;
    }
    statusMutation.mutate(
      {
        orderId: activeOrderId,
        payload: {
          status: OrderStatus.PACKED,
          reason: t("workspace.packedAuditReason"),
        },
      },
      {
        onSuccess: () => {
          playPackingConfirmSound(soundEnabled);
        },
        onError: () => {
          playPackingErrorSound(soundEnabled);
        },
      },
    );
  };

  const handleEnsureOrderPacked = async (): Promise<boolean> => {
    if (!activeOrderId) {
      return false;
    }
    try {
      await statusMutation.mutateAsync({
        orderId: activeOrderId,
        payload: {
          status: OrderStatus.PACKED,
          reason: t("workspace.packedAuditReason"),
        },
      });
      playPackingConfirmSound(soundEnabled);
      return true;
    } catch {
      playPackingErrorSound(soundEnabled);
      return false;
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        hideDescriptionOnMobile
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={soundEnabled}
            aria-label={t("toggleSound")}
            onClick={toggleSoundEnabled}
            className="bg-card"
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
        }
      />

      <div className="grid gap-5 lg:grid-cols-[320px_1fr] xl:grid-cols-[356px_1fr]">
        <div className="min-w-0 lg:sticky lg:top-[4.5rem] lg:self-start">
          <PackingQueue
            selectedOrderId={activeOrderId}
            onSelectOrder={handleSelectOrder}
          />
        </div>

        <div className="min-w-0 space-y-6">
          {!activeOrderId ? (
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
            <ProblemAlert
              error={detailQuery.error}
              operationKind="read"
              title={t("workspace.orderErrorTitle")}
              className="rounded-xl p-4"
            />
          ) : detailQuery.data ? (
            <>
              <PackingWorkspace
                key={detailQuery.data.order.id}
                detail={detailQuery.data}
                sourceIntegrationName={sourceIntegrationName}
                isMarkingPacked={statusMutation.isPending}
                markPackedError={statusMutation.error}
                onMarkAsPacked={handleMarkAsPacked}
              />

              <ShipmentDispatchPanel
                key={`dispatch-${detailQuery.data.order.id}`}
                detail={detailQuery.data}
                soundEnabled={soundEnabled}
                onEnsureOrderPacked={handleEnsureOrderPacked}
                hasNextOrder={Boolean(nextOrder)}
                onSelectNextOrder={
                  nextOrder ? () => handleSelectOrder(nextOrder.id) : undefined
                }
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
