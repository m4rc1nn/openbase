"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  OrderStatus,
  validateDispatchShipmentPackage,
  type DispatchPackageField,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RotateCcw,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isApiProblemError } from "@/lib/api/errors";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { queryKeys } from "@/lib/query-keys";
import {
  buildPackagePayloadFromInputs,
  filterActiveCourierIntegrations,
} from "./packing-state";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";
import {
  useDispatchShipmentMutation,
  useIntegrationsListQuery,
  useShipmentDispatchStatusQuery,
} from "./use-packing-queries";

export interface ShipmentDispatchPanelProps {
  readonly detail: OrderDetailResponse;
  readonly soundEnabled?: boolean;
}

interface PackageFieldErrors {
  readonly courier?: string;
  readonly weight?: string;
  readonly width?: string;
  readonly height?: string;
  readonly length?: string;
}

function pickFieldError(
  errors: PackageFieldErrors,
  field: DispatchPackageField | "courier",
): string | undefined {
  switch (field) {
    case "courier":
      return errors.courier;
    case "weight":
      return errors.weight;
    case "width":
      return errors.width;
    case "height":
      return errors.height;
    case "length":
      return errors.length;
    case "root":
      return undefined;
  }
}

export function ShipmentDispatchPanel({
  detail,
  soundEnabled = false,
}: ShipmentDispatchPanelProps) {
  const t = useTranslations("packing.dispatch");
  const queryClient = useQueryClient();
  const integrationsQuery = useIntegrationsListQuery();
  const dispatchMutation = useDispatchShipmentMutation();

  const [selectedCourierId, setSelectedCourierId] = useState("");
  const [weight, setWeight] = useState("1.0");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [length, setLength] = useState("");
  const [fieldErrors, setFieldErrors] = useState<PackageFieldErrors>({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [activeDispatchId, setActiveDispatchId] = useState<string | null>(null);

  const activeCouriers = filterActiveCourierIntegrations(
    integrationsQuery.data?.data ?? [],
  );

  const effectiveCourierId =
    selectedCourierId && activeCouriers.some((c) => c.id === selectedCourierId)
      ? selectedCourierId
      : (activeCouriers[0]?.id ?? "");

  const selectedCourier = activeCouriers.find(
    (c) => c.id === effectiveCourierId,
  );

  const dispatchStatusQuery = useShipmentDispatchStatusQuery(activeDispatchId);
  const dispatchStatus = dispatchStatusQuery.data;
  const lastSoundedStatusRef = useRef<string | null>(null);
  const lastSubmittedPayloadRef = useRef<string | null>(null);

  const isAwaitingShipment =
    dispatchStatus?.status === "PROCESSED" && dispatchStatus.shipment === null;
  const isDispatchComplete =
    dispatchStatus?.status === "PROCESSED" && dispatchStatus.shipment !== null;

  useEffect(() => {
    if (!activeDispatchId || !dispatchStatus) {
      return;
    }
    if (isDispatchComplete) {
      const statusKey = `${activeDispatchId}:COMPLETE`;
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
      if (lastSoundedStatusRef.current !== statusKey) {
        lastSoundedStatusRef.current = statusKey;
        playPackingConfirmSound(soundEnabled);
      }
    } else if (dispatchStatus.status === "FAILED") {
      const statusKey = `${activeDispatchId}:FAILED`;
      if (lastSoundedStatusRef.current !== statusKey) {
        lastSoundedStatusRef.current = statusKey;
        playPackingErrorSound(soundEnabled);
      }
    }
  }, [
    activeDispatchId,
    dispatchStatus,
    isDispatchComplete,
    queryClient,
    soundEnabled,
  ]);

  const validateForm = (
    onlyField?: DispatchPackageField | "courier",
  ): boolean => {
    const pkg = buildPackagePayloadFromInputs({
      weight,
      width,
      height,
      length,
    });
    const result = validateDispatchShipmentPackage(pkg);
    const nextErrors: PackageFieldErrors = {};

    if ((!onlyField || onlyField === "courier") && !effectiveCourierId) {
      Object.assign(nextErrors, { courier: t("courierRequiredError") });
    }

    if (!result.valid) {
      for (const issue of result.errors) {
        if (onlyField && issue.field !== onlyField) {
          continue;
        }
        if (issue.field === "weight") {
          Object.assign(nextErrors, { weight: t("packageErrorWeight") });
        } else if (
          issue.field === "width" ||
          issue.field === "height" ||
          issue.field === "length"
        ) {
          Object.assign(nextErrors, {
            [issue.field]: t("packageErrorDimension"),
          });
        }
      }
    }

    if (onlyField) {
      if (onlyField !== "root") {
        setFieldErrors((prev) => ({
          ...prev,
          [onlyField]: pickFieldError(nextErrors, onlyField),
        }));
      }
    } else {
      setFieldErrors(nextErrors);
    }

    return Object.keys(nextErrors).length === 0 && result.valid;
  };

  const canAttemptDispatch =
    detail.order.status === OrderStatus.PACKED && activeCouriers.length > 0;

  const isInFlight =
    dispatchMutation.isPending ||
    dispatchStatus?.status === "PENDING" ||
    dispatchStatus?.status === "PROCESSING" ||
    isAwaitingShipment;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canAttemptDispatch || isInFlight) {
      return;
    }

    const valid = validateForm();
    if (!valid || !effectiveCourierId) {
      const firstInvalidElementId = !effectiveCourierId
        ? "packing-courier-select"
        : fieldErrors.weight ||
            !(Number(weight) >= 0.05 && Number(weight) <= 1000)
          ? "pkg-weight"
          : width.trim().length > 0 &&
              !(Number(width) >= 1 && Number(width) <= 5000)
            ? "pkg-width"
            : height.trim().length > 0 &&
                !(Number(height) >= 1 && Number(height) <= 5000)
              ? "pkg-height"
              : length.trim().length > 0 &&
                  !(Number(length) >= 1 && Number(length) <= 5000)
                ? "pkg-length"
                : null;
      if (firstInvalidElementId) {
        document.getElementById(firstInvalidElementId)?.focus();
      }
      return;
    }

    const pkg = buildPackagePayloadFromInputs({
      weight,
      width,
      height,
      length,
    });
    const validation = validateDispatchShipmentPackage(pkg);
    if (!validation.valid) {
      return;
    }

    const requestPayload = {
      orderId: detail.order.id,
      courierIntegrationId: effectiveCourierId,
      package: validation.value,
    };
    const payloadSignature = JSON.stringify(requestPayload);
    let keyToSend = idempotencyKey;
    if (
      lastSubmittedPayloadRef.current !== null &&
      lastSubmittedPayloadRef.current !== payloadSignature
    ) {
      keyToSend = crypto.randomUUID();
      setIdempotencyKey(keyToSend);
    }
    lastSubmittedPayloadRef.current = payloadSignature;

    dispatchMutation.mutate(
      {
        payload: requestPayload,
        idempotencyKey: keyToSend,
      },
      {
        onSuccess: (accepted) => {
          setActiveDispatchId(accepted.dispatchId);
        },
        onError: () => {
          playPackingErrorSound(soundEnabled);
        },
      },
    );
  };

  const handleStartFreshDispatchAttempt = () => {
    dispatchMutation.reset();
    setActiveDispatchId(null);
    lastSubmittedPayloadRef.current = null;
    setIdempotencyKey(crypto.randomUUID());
  };

  const trackingNumber =
    dispatchStatus?.shipment?.trackingNumber ??
    detail.shipment?.trackingNumber ??
    null;
  const trackingUrl =
    dispatchStatus?.shipment?.trackingUrl ??
    detail.shipment?.trackingUrl ??
    null;
  const hasLabel =
    Boolean(detail.shipment?.hasLabel) ||
    Boolean(dispatchStatus?.shipment?.labelSizeBytes);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Truck aria-hidden="true" className="size-4" />
          <span>{t("heading")}</span>
        </CardTitle>
        <CardDescription>{t("subtitle")}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {detail.order.status === OrderStatus.DISPATCHED ? (
          <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
            <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
              <span>{t("alreadyDispatched")}</span>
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
                  href={getShipmentLabelUrl(detail.order.id)}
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
        ) : detail.order.status !== OrderStatus.PACKED ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("requiresPacked")}
          </p>
        ) : null}

        {integrationsQuery.error ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300"
          >
            {t("courierLoadError", {
              reason: isApiProblemError(integrationsQuery.error)
                ? (integrationsQuery.error.detail ??
                  integrationsQuery.error.title)
                : integrationsQuery.error.message,
            })}
          </div>
        ) : !integrationsQuery.isPending && activeCouriers.length === 0 ? (
          <div className="rounded-lg border border-dashed p-4 text-xs">
            <p className="font-medium text-foreground">
              {t("noCouriersTitle")}
            </p>
            <p className="mt-1 text-muted-foreground">
              {t("noCouriersDescription")}
            </p>
          </div>
        ) : null}

        {detail.order.status === OrderStatus.PACKED &&
        activeCouriers.length > 0 ? (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="packing-courier-select"
                className="block text-sm font-medium text-foreground"
              >
                {t("courierLabel")}
              </label>
              <Select
                value={effectiveCourierId}
                onValueChange={(value) => {
                  if (value) {
                    setSelectedCourierId(value);
                    setFieldErrors((prev) => ({ ...prev, courier: undefined }));
                  }
                }}
                disabled={isInFlight}
              >
                <SelectTrigger
                  id="packing-courier-select"
                  className="w-full"
                  aria-invalid={fieldErrors.courier ? "true" : "false"}
                >
                  <SelectValue>
                    {selectedCourier
                      ? `${selectedCourier.name} (${selectedCourier.provider})`
                      : t("courierPlaceholder")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {activeCouriers.map((courier) => (
                    <SelectItem key={courier.id} value={courier.id}>
                      {courier.name} ({courier.provider})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.courier ? (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.courier}
                </p>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="pkg-weight"
                  className="block text-sm font-medium text-foreground"
                >
                  {t("weightLabel")} <span aria-hidden="true">*</span>
                </label>
                <p
                  id="pkg-weight-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t("weightHint")}
                </p>
                <Input
                  id="pkg-weight"
                  name="weight"
                  type="text"
                  inputMode="decimal"
                  required
                  value={weight}
                  onChange={(event) => {
                    setWeight(event.target.value);
                    if (fieldErrors.weight) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        weight: undefined,
                      }));
                    }
                  }}
                  onBlur={() => validateForm("weight")}
                  aria-invalid={fieldErrors.weight ? "true" : "false"}
                  aria-describedby={
                    fieldErrors.weight
                      ? "pkg-weight-hint pkg-weight-err"
                      : "pkg-weight-hint"
                  }
                  disabled={isInFlight}
                />
                {fieldErrors.weight ? (
                  <p id="pkg-weight-err" className="text-xs text-destructive">
                    {fieldErrors.weight}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pkg-width"
                  className="block text-sm font-medium text-foreground"
                >
                  {t("widthLabel")}
                </label>
                <p id="pkg-dim-hint" className="text-xs text-muted-foreground">
                  {t("dimensionsHint")}
                </p>
                <Input
                  id="pkg-width"
                  name="width"
                  type="text"
                  inputMode="numeric"
                  value={width}
                  onChange={(event) => {
                    setWidth(event.target.value);
                    if (fieldErrors.width) {
                      setFieldErrors((prev) => ({ ...prev, width: undefined }));
                    }
                  }}
                  onBlur={() => validateForm("width")}
                  aria-invalid={fieldErrors.width ? "true" : "false"}
                  aria-describedby={
                    fieldErrors.width
                      ? "pkg-dim-hint pkg-width-err"
                      : "pkg-dim-hint"
                  }
                  disabled={isInFlight}
                />
                {fieldErrors.width ? (
                  <p id="pkg-width-err" className="text-xs text-destructive">
                    {fieldErrors.width}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pkg-height"
                  className="block text-sm font-medium text-foreground"
                >
                  {t("heightLabel")}
                </label>
                <Input
                  id="pkg-height"
                  name="height"
                  type="text"
                  inputMode="numeric"
                  value={height}
                  onChange={(event) => {
                    setHeight(event.target.value);
                    if (fieldErrors.height) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        height: undefined,
                      }));
                    }
                  }}
                  onBlur={() => validateForm("height")}
                  aria-invalid={fieldErrors.height ? "true" : "false"}
                  aria-describedby={
                    fieldErrors.height ? "pkg-height-err" : "pkg-dim-hint"
                  }
                  disabled={isInFlight}
                />
                {fieldErrors.height ? (
                  <p id="pkg-height-err" className="text-xs text-destructive">
                    {fieldErrors.height}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pkg-length"
                  className="block text-sm font-medium text-foreground"
                >
                  {t("lengthLabel")}
                </label>
                <Input
                  id="pkg-length"
                  name="length"
                  type="text"
                  inputMode="numeric"
                  value={length}
                  onChange={(event) => {
                    setLength(event.target.value);
                    if (fieldErrors.length) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        length: undefined,
                      }));
                    }
                  }}
                  onBlur={() => validateForm("length")}
                  aria-invalid={fieldErrors.length ? "true" : "false"}
                  aria-describedby={
                    fieldErrors.length ? "pkg-length-err" : "pkg-dim-hint"
                  }
                  disabled={isInFlight}
                />
                {fieldErrors.length ? (
                  <p id="pkg-length-err" className="text-xs text-destructive">
                    {fieldErrors.length}
                  </p>
                ) : null}
              </div>
            </div>

            {dispatchMutation.error ? (
              <ProblemAlert
                error={dispatchMutation.error}
                action={
                  <Button
                    type="submit"
                    variant="outline"
                    size="xs"
                    disabled={isInFlight}
                  >
                    {t("retryNetworkDispatch")}
                  </Button>
                }
              />
            ) : null}

            {!activeDispatchId ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">
                  {t("idempotencyNote", { key: idempotencyKey.slice(0, 8) })}
                </span>
                <Button type="submit" disabled={isInFlight}>
                  {dispatchMutation.isPending ? (
                    <>
                      <Loader2
                        aria-hidden="true"
                        className="size-4 animate-spin"
                      />
                      <span>{t("submittingDispatch")}</span>
                    </>
                  ) : (
                    <span>{t("submitDispatch")}</span>
                  )}
                </Button>
              </div>
            ) : null}
          </form>
        ) : null}

        {activeDispatchId && dispatchStatus ? (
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
              <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
                <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                  <span>{t("dispatchProcessed")}</span>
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
                      href={getShipmentLabelUrl(detail.order.id)}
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
                  onClick={handleStartFreshDispatchAttempt}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                  <span>{t("retryNewDispatch")}</span>
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
