"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  IntegrationStatus,
  OrderStatus,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  validateDispatchShipmentPackage,
  type DispatchPackageField,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { AlertOctagon, CheckCircle2, Truck } from "lucide-react";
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
import { isApiProblemError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/query-keys";
import {
  buildPackagePayloadFromCmInputs,
  filterActiveCourierIntegrations,
} from "./packing-state";
import {
  ShipmentDispatchForm,
  type PackageFieldErrors,
} from "./shipment-dispatch-form";
import {
  ShipmentDispatchStatusCard,
  ShipmentSuccessBanner,
} from "./shipment-dispatch-status";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
} from "./sound-feedback";
import {
  useDispatchShipmentMutation,
  useIntegrationSummariesQuery,
  useShipmentDispatchStatusQuery,
  useUpdateOrderStatusMutation,
} from "./use-packing-queries";

export interface ShipmentDispatchPanelProps {
  readonly detail: OrderDetailResponse;
  readonly soundEnabled?: boolean;
}

const FIELD_ELEMENT_IDS: Readonly<Record<keyof PackageFieldErrors, string>> = {
  courier: "packing-courier-select",
  weight: "pkg-weight",
  width: "pkg-width",
  height: "pkg-height",
  length: "pkg-length",
};

const FIELD_FOCUS_ORDER: readonly (keyof PackageFieldErrors)[] = [
  "courier",
  "weight",
  "width",
  "height",
  "length",
];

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
  const integrationsQuery = useIntegrationSummariesQuery();
  const dispatchMutation = useDispatchShipmentMutation();
  const handoverMutation = useUpdateOrderStatusMutation();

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

  const allIntegrations = integrationsQuery.data?.data ?? [];
  const activeCouriers = filterActiveCourierIntegrations(allIntegrations);
  const orderIntegration = allIntegrations.find(
    (item) => item.id === detail.order.integrationId,
  );
  const isAllegroOrder =
    orderIntegration?.provider.toUpperCase() === "ALLEGRO" &&
    orderIntegration.status === IntegrationStatus.ACTIVE;

  const effectiveCourierId =
    selectedCourierId && activeCouriers.some((c) => c.id === selectedCourierId)
      ? selectedCourierId
      : (activeCouriers[0]?.id ?? "");

  const selectedCourier = activeCouriers.find(
    (c) => c.id === effectiveCourierId,
  );

  const marketplaceConflict = parseOrderMarketplaceConflict(
    detail.order.metadata,
  );
  const codResolution = resolveCodAmountDue(detail.order, {
    supportedCurrencies:
      selectedCourier?.provider.toUpperCase() === "INPOST"
        ? ["PLN"]
        : undefined,
  });
  const isBlockedByConflict = Boolean(marketplaceConflict);
  const isBlockedByCod = codResolution.status === "BLOCKED";

  const dispatchStatusQuery = useShipmentDispatchStatusQuery(activeDispatchId);
  const dispatchStatus = dispatchStatusQuery.data;
  const lastSoundedStatusRef = useRef<string | null>(null);
  const lastSubmittedPayloadRef = useRef<string | null>(null);

  const isAwaitingShipment =
    dispatchStatus?.status === "PROCESSED" && dispatchStatus.shipment === null;
  const isDispatchComplete =
    dispatchStatus?.status === "PROCESSED" && dispatchStatus.shipment !== null;

  const hasExistingShipment = Boolean(detail.shipment);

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
  ): { readonly valid: boolean; readonly errors: PackageFieldErrors } => {
    const pkg = buildPackagePayloadFromCmInputs({
      weight,
      widthCm: width,
      heightCm: height,
      lengthCm: length,
    });
    const result = validateDispatchShipmentPackage(pkg);
    const nextErrors: PackageFieldErrors = {};

    if (
      (!onlyField || onlyField === "courier") &&
      !effectiveCourierId &&
      !isAllegroOrder
    ) {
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

    return {
      valid: Object.keys(nextErrors).length === 0 && result.valid,
      errors: nextErrors,
    };
  };

  const canAttemptDispatch =
    detail.order.status === OrderStatus.PACKED &&
    (activeCouriers.length > 0 || isAllegroOrder) &&
    !hasExistingShipment &&
    !isBlockedByConflict &&
    !isBlockedByCod;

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

    const { valid, errors } = validateForm();
    if (!valid || (!effectiveCourierId && !isAllegroOrder)) {
      const firstInvalidField = FIELD_FOCUS_ORDER.find((field) =>
        Boolean(errors[field]),
      );
      if (firstInvalidField) {
        document.getElementById(FIELD_ELEMENT_IDS[firstInvalidField])?.focus();
      }
      return;
    }

    const pkg = buildPackagePayloadFromCmInputs({
      weight,
      widthCm: width,
      heightCm: height,
      lengthCm: length,
    });
    const validation = validateDispatchShipmentPackage(pkg);
    if (!validation.valid) {
      return;
    }

    const requestPayload = {
      orderId: detail.order.id,
      ...(effectiveCourierId
        ? { courierIntegrationId: effectiveCourierId }
        : {}),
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

  const handleConfirmHandover = () => {
    handoverMutation.mutate(
      {
        orderId: detail.order.id,
        payload: {
          status: OrderStatus.DISPATCHED,
          reason: "Parcel handed over to carrier",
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

  const handoverButton =
    detail.order.status === OrderStatus.PACKED && !isBlockedByConflict ? (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={handoverMutation.isPending}
        onClick={handleConfirmHandover}
      >
        <CheckCircle2 aria-hidden="true" className="size-3.5" />
        <span>
          {handoverMutation.isPending
            ? t("confirmingHandover")
            : t("confirmHandoverButton")}
        </span>
      </Button>
    ) : null;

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
          <ShipmentSuccessBanner
            orderId={detail.order.id}
            heading={t("alreadyDispatched")}
            trackingNumber={trackingNumber}
            trackingUrl={trackingUrl}
            hasLabel={hasLabel}
          />
        ) : detail.order.status !== OrderStatus.PACKED ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("requiresPacked")}
          </p>
        ) : null}

        {detail.order.status === OrderStatus.PACKED &&
        hasExistingShipment &&
        !activeDispatchId ? (
          <ShipmentSuccessBanner
            orderId={detail.order.id}
            heading={t("labelReadyHeading")}
            description={t("labelReadyDescription")}
            trackingNumber={trackingNumber}
            trackingUrl={trackingUrl}
            hasLabel={hasLabel}
            extraAction={handoverButton}
          />
        ) : null}

        {handoverMutation.error ? (
          <ProblemAlert error={handoverMutation.error} />
        ) : null}

        {detail.order.status === OrderStatus.PACKED &&
        !hasExistingShipment &&
        isBlockedByConflict ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <AlertOctagon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <span>{t("blockedByConflict")}</span>
          </div>
        ) : null}

        {detail.order.status === OrderStatus.PACKED &&
        !hasExistingShipment &&
        !isBlockedByConflict &&
        isBlockedByCod ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <AlertOctagon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <span>{t("blockedByCod")}</span>
          </div>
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
        ) : !integrationsQuery.isPending &&
          activeCouriers.length === 0 &&
          !isAllegroOrder ? (
          <div className="rounded-lg border border-dashed p-4 text-xs">
            <p className="font-medium text-foreground">
              {t("noCouriersTitle")}
            </p>
            <p className="mt-1 text-muted-foreground">
              {t("noCouriersDescription")}
            </p>
          </div>
        ) : null}

        {canAttemptDispatch ? (
          <ShipmentDispatchForm
            isAllegroOrder={isAllegroOrder}
            activeCouriers={activeCouriers}
            effectiveCourierId={effectiveCourierId}
            selectedCourier={selectedCourier}
            weight={weight}
            width={width}
            height={height}
            length={length}
            fieldErrors={fieldErrors}
            activeDispatchId={activeDispatchId}
            isInFlight={isInFlight}
            isSubmitting={dispatchMutation.isPending}
            submitError={dispatchMutation.error}
            onSelectCourier={(value) => {
              setSelectedCourierId(value);
              setFieldErrors((prev) => ({ ...prev, courier: undefined }));
            }}
            onChangeWeight={(value) => {
              setWeight(value);
              if (fieldErrors.weight) {
                setFieldErrors((prev) => ({ ...prev, weight: undefined }));
              }
            }}
            onChangeWidth={(value) => {
              setWidth(value);
              if (fieldErrors.width) {
                setFieldErrors((prev) => ({ ...prev, width: undefined }));
              }
            }}
            onChangeHeight={(value) => {
              setHeight(value);
              if (fieldErrors.height) {
                setFieldErrors((prev) => ({ ...prev, height: undefined }));
              }
            }}
            onChangeLength={(value) => {
              setLength(value);
              if (fieldErrors.length) {
                setFieldErrors((prev) => ({ ...prev, length: undefined }));
              }
            }}
            onBlurField={(field) => {
              validateForm(field);
            }}
            onSubmit={handleSubmit}
          />
        ) : null}

        {activeDispatchId && dispatchStatus ? (
          <ShipmentDispatchStatusCard
            orderId={detail.order.id}
            dispatchStatus={dispatchStatus}
            isAwaitingShipment={isAwaitingShipment}
            isDispatchComplete={isDispatchComplete}
            trackingNumber={trackingNumber}
            trackingUrl={trackingUrl}
            hasLabel={hasLabel}
            handoverAction={handoverButton}
            onStartFreshDispatchAttempt={handleStartFreshDispatchAttempt}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
