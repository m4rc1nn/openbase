"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { OrderStatus } from "@openbase/contracts";
import { ArrowRight, PackageCheck, Volume2, VolumeX } from "lucide-react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUiStore } from "@/stores/ui-store";
import { requiresReview } from "./packing-state";
import { PackingQueue } from "./packing-queue";
import { PackingWorkspace } from "./packing-workspace";
import { ShipmentDispatchPanel } from "./shipment-dispatch-panel";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";
import {
  useIntegrationSummariesQuery,
  usePackableOrdersQuery,
  useOrderDetailQuery,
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

  const [selectedIntegrationId, setSelectedIntegrationId] = useState("all");
  const [activeSearchTerm, setActiveSearchTerm] = useState<string>();
  const queue = usePackableOrdersQuery(activeSearchTerm);
  const nextOrder = queue.orders.find(
    (order) =>
      order.id !== activeOrderId &&
      order.status === OrderStatus.PAID &&
      !requiresReview(order) &&
      (selectedIntegrationId === "all" ||
        order.integrationId === selectedIntegrationId),
  );
  const detailQuery = useOrderDetailQuery(activeOrderId);
  const integrationsQuery = useIntegrationSummariesQuery();
  const statusMutation = useUpdateOrderStatusMutation();

  const detail = detailQuery.data;
  const sourceIntegration = detail
    ? (integrationsQuery.data?.data ?? []).find(
        (item) => item.id === detail.order.integrationId,
      )
    : undefined;

  const handleSelectOrder = (orderId: string) => {
    statusMutation.reset();
    setSelectedOrderId(orderId);
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    next.set("orderId", orderId);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const handleMarkAsPacked = async () => {
    if (
      !activeOrderId ||
      statusMutation.isPending ||
      detail?.order.id !== activeOrderId ||
      detail.order.status !== OrderStatus.PAID ||
      requiresReview(detail.order)
    )
      return false;
    try {
      const updated = await statusMutation.mutateAsync({
        orderId: activeOrderId,
        payload: {
          status: OrderStatus.PACKED,
          reason: "Packed at warehouse packing station",
        },
      });
      if (updated.status !== OrderStatus.PACKED || updated.id !== activeOrderId)
        return false;
      playPackingConfirmSound(soundEnabled);
      return true;
    } catch {
      playPackingErrorSound(soundEnabled);
      return false;
    }
  };

  const startNext = () => {
    if (nextOrder) handleSelectOrder(nextOrder.id);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("pageTitle")}
        className="print:hidden"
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

      <div className="packing-print grid items-start gap-4 lg:grid-cols-[305px_minmax(0,1fr)] xl:grid-cols-[336px_minmax(0,1fr)]">
        <PackingQueue
          queueQuery={queue}
          activeSearchTerm={activeSearchTerm}
          setActiveSearchTerm={setActiveSearchTerm}
          selectedIntegrationId={selectedIntegrationId}
          setSelectedIntegrationId={setSelectedIntegrationId}
          selectedOrderId={activeOrderId}
          onSelectOrder={handleSelectOrder}
          integrations={integrationsQuery.data?.data ?? []}
        />

        <div className="flex min-w-0 flex-col gap-3">
          {!activeOrderId ? (
            <EmptyState
              icon={<PackageCheck className="size-5" />}
              title={t("workspace.noOrderTitle")}
              description={t("workspace.noOrderDescription")}
              action={
                nextOrder && !queue.isFetching ? (
                  <Button onClick={startNext}>
                    {t("workspace.start")} <ArrowRight aria-hidden="true" />
                  </Button>
                ) : undefined
              }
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
              title={t("workspace.orderErrorTitle")}
              className="rounded-xl p-4"
            />
          ) : detail ? (
            <PackingWorkspace
              key={detail.order.id}
              detail={detail}
              sourceIntegrationName={sourceIntegration?.name}
              sourceIntegrationProvider={sourceIntegration?.provider}
              isMarkingPacked={statusMutation.isPending}
              markPackedError={statusMutation.error}
              soundEnabled={soundEnabled}
              onMarkAsPacked={() => void handleMarkAsPacked()}
              renderDispatch={(ready) => (
                <ShipmentDispatchPanel
                  detail={detail}
                  soundEnabled={soundEnabled}
                  packing={{
                    ready,
                    pending: statusMutation.isPending,
                    pack: handleMarkAsPacked,
                    next:
                      nextOrder && !queue.isFetching ? startNext : undefined,
                  }}
                />
              )}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
