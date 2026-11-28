"use client";

import type { ShipmentDispatchStatusResponse } from "@openbase/contracts";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { getShipmentLabelUrl } from "@/lib/api/shipments";

export interface ShipmentSuccessBannerProps {
  readonly orderId: string;
  readonly heading: string;
  readonly trackingNumber: string | null;
  readonly trackingUrl: string | null;
  readonly hasLabel: boolean;
}

export function ShipmentSuccessBanner({
  orderId,
  heading,
  trackingNumber,
  trackingUrl,
  hasLabel,
}: ShipmentSuccessBannerProps) {
  const t = useTranslations("packing.dispatch");

  return (
    <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
      <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
        <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
        <span>{heading}</span>
      </div>
      {trackingNumber ? (
        <p className="font-mono text-xs text-foreground">
          {t("trackingNumber", { trackingNumber })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {trackingUrl ? (
          <a
            href={trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium hover:bg-muted"
          >
            <span>{t("trackShipment")}</span>
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
        {hasLabel ? (
          <a
            href={getShipmentLabelUrl(orderId)}
            target="_blank"
            rel="noopener noreferrer"
            download
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Download aria-hidden="true" className="size-3.5" />
            <span>{t("downloadLabel")}</span>
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">
            {t("labelPending")}
          </span>
        )}
      </div>
    </div>
  );
}

export interface ShipmentDispatchStatusCardProps {
  readonly orderId: string;
  readonly dispatchStatus: ShipmentDispatchStatusResponse;
  readonly isAwaitingShipment: boolean;
  readonly isDispatchComplete: boolean;
  readonly trackingNumber: string | null;
  readonly trackingUrl: string | null;
  readonly hasLabel: boolean;
  readonly onStartFreshDispatchAttempt: () => void;
}

export function ShipmentDispatchStatusCard({
  orderId,
  dispatchStatus,
  isAwaitingShipment,
  isDispatchComplete,
  trackingNumber,
  trackingUrl,
  hasLabel,
  onStartFreshDispatchAttempt,
}: ShipmentDispatchStatusCardProps) {
  const t = useTranslations("packing.dispatch");

  return (
    <div aria-live="polite" className="space-y-3">
      {(dispatchStatus.status === "PENDING" ||
        dispatchStatus.status === "PROCESSING" ||
        isAwaitingShipment) && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
          <Loader2
            aria-hidden="true"
            className="size-4 shrink-0 animate-spin text-primary"
          />
          <span>
            {isAwaitingShipment
              ? t("awaitingCourierLabel")
              : dispatchStatus.status === "PENDING"
                ? t("dispatchAccepted", { status: dispatchStatus.status })
                : t("dispatchProcessing", {
                    status: dispatchStatus.status,
                    retryCount: dispatchStatus.retryCount,
                  })}
          </span>
        </div>
      )}

      {isDispatchComplete && (
        <ShipmentSuccessBanner
          orderId={orderId}
          heading={t("dispatchProcessed")}
          trackingNumber={trackingNumber}
          trackingUrl={trackingUrl}
          hasLabel={hasLabel}
        />
      )}

      {dispatchStatus.status === "FAILED" && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            <span>{t("dispatchFailed")}</span>
          </div>
          <p>{dispatchStatus.lastError ?? t("unknownDispatchError")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onStartFreshDispatchAttempt}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            <span>{t("retryNewDispatch")}</span>
          </Button>
        </div>
      )}
    </div>
  );
}

