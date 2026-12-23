"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ShipmentDispatchStatusResponse } from "@openbase/contracts";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  RotateCcw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { toSafeExternalUrl } from "@/lib/safe-url";

function LabelPrintLink({ orderId }: { orderId: string }) {
  const t = useTranslations("packing.dispatch");
  const source = getShipmentLabelUrl(orderId, "inline");
  const [pdfUrl, setPdfUrl] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    let localUrl: string | undefined;
    async function prepareLabel() {
      try {
        const response = await fetch(source, {
          signal: controller.signal,
          credentials: "same-origin",
          cache: "no-store",
        });
        if (
          !response.ok ||
          response.headers.get("content-type")?.split(";")[0]?.trim() !==
            "application/pdf"
        )
          return;
        const pdf = await response.blob();
        if (controller.signal.aborted || !pdf.size) return;
        localUrl = URL.createObjectURL(pdf);
        setPdfUrl(localUrl);
      } catch {
        // The original link still opens the authenticated endpoint on demand.
      }
    }
    void prepareLabel();
    return () => {
      controller.abort();
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [source]);

  return (
    <a
      href={pdfUrl ?? source}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: "default", size: "sm" })}
    >
      <Printer aria-hidden="true" className="size-3.5" />
      <span>{t("openToPrintLabel")}</span>
    </a>
  );
}

export interface ShipmentSuccessBannerProps {
  readonly orderId: string;
  readonly heading: string;
  readonly description?: string;
  readonly variant?: "success" | "warning";
  readonly trackingNumber: string | null;
  readonly trackingUrl: string | null;
  readonly hasLabel: boolean;
  readonly extraAction?: ReactNode;
}

export function ShipmentSuccessBanner({
  orderId,
  heading,
  description,
  variant = "success",
  trackingNumber,
  trackingUrl,
  hasLabel,
  extraAction,
}: ShipmentSuccessBannerProps) {
  const t = useTranslations("packing.dispatch");
  const isWarning = variant === "warning";

  return (
    <div
      className={
        isWarning
          ? "space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
          : "space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm"
      }
    >
      <div
        className={
          isWarning
            ? "flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300"
            : "flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300"
        }
      >
        {isWarning ? (
          <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
        ) : (
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
        )}
        <span>{heading}</span>
      </div>
      {description ? (
        <p className="text-xs text-muted-foreground">{description}</p>
      ) : null}
      {trackingNumber ? (
        <p translate="no" className="font-mono text-xs text-foreground">
          {t("trackingNumber", { trackingNumber })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {hasLabel ? (
          <>
            <LabelPrintLink
              key={`${orderId}:${trackingNumber}`}
              orderId={orderId}
            />
            <a
              href={getShipmentLabelUrl(orderId, "attachment")}
              download
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download aria-hidden="true" className="size-3.5" />
              <span>{t("downloadLabel")}</span>
            </a>
          </>
        ) : !isWarning ? (
          <span className="text-xs text-muted-foreground">
            {t("labelPending")}
          </span>
        ) : null}
        {(() => {
          const safeTrackingUrl = toSafeExternalUrl(trackingUrl);
          return safeTrackingUrl ? (
            <a
              href={safeTrackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <span>{t("trackShipment")}</span>
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          ) : null;
        })()}
        {extraAction}
      </div>
      {hasLabel ? (
        <p className="text-xs text-muted-foreground">{t("printHint")}</p>
      ) : null}
    </div>
  );
}

export interface ShipmentDispatchStatusCardProps {
  readonly orderId: string;
  readonly dispatchStatus: ShipmentDispatchStatusResponse;
  readonly isAwaitingShipment: boolean;
  readonly isDispatchComplete: boolean;
  readonly isDispatchTimedOut?: boolean;
  readonly trackingNumber: string | null;
  readonly trackingUrl: string | null;
  readonly hasLabel: boolean;
  readonly handoverAction?: ReactNode;
  readonly onStartFreshDispatchAttempt: () => void;
}

export function ShipmentDispatchStatusCard({
  orderId,
  dispatchStatus,
  isAwaitingShipment,
  isDispatchComplete,
  isDispatchTimedOut = false,
  trackingNumber,
  trackingUrl,
  hasLabel,
  handoverAction,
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
                ? t("dispatchAccepted")
                : t("dispatchProcessing", {
                    retryCount: dispatchStatus.retryCount,
                  })}
          </span>
        </div>
      )}

      {isDispatchComplete && (
        <ShipmentSuccessBanner
          orderId={orderId}
          variant={hasLabel ? "success" : "warning"}
          heading={
            hasLabel
              ? t("dispatchProcessed")
              : t("shipmentCreatedNoLabelHeading")
          }
          description={
            hasLabel
              ? t("labelReadyDescription")
              : t("shipmentCreatedNoLabelDescription")
          }
          trackingNumber={trackingNumber}
          trackingUrl={trackingUrl}
          hasLabel={hasLabel}
          extraAction={handoverAction}
        />
      )}

      {isDispatchTimedOut && !isDispatchComplete && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            <span>{t("dispatchTimedOutTitle")}</span>
          </div>
          <p>{t("dispatchTimedOutDescription")}</p>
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
