"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CourierBindingMode,
  IntegrationStatus,
  OrderStatus,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  validateDispatchShipmentPackage,
  type DispatchPackageField,
  type OrderDetailResponse,
} from "@openbase/contracts";
import {
  getCourierProviderDescriptor,
  resolveEligibleCouriersForOrder,
} from "@openbase/integrations-core/eligibility";
import { useQueryClient } from "@tanstack/react-query";
import { AlertOctagon, ArrowRight, Info, Loader2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/query-keys";
import {
  buildMultiPackagePayloads,
  createDefaultPackageDraft,
  MAX_DISPATCH_PACKAGES,
  type DispatchPackageDraft,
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
  SHIPMENT_AWAIT_TIMEOUT_MS,
  useDispatchShipmentMutation,
  useIntegrationSummariesQuery,
  useShipmentDispatchStatusQuery,
  useWzaDeliveryProposalsQuery,
} from "./use-packing-queries";

export interface ShipmentDispatchPanelProps {
  readonly detail: OrderDetailResponse;
  readonly soundEnabled?: boolean;
  readonly packing?: {
    ready: boolean;
    pending: boolean;
    pack: () => Promise<boolean>;
    next?: () => void;
  };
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

export function ShipmentDispatchPanel({
  detail,
  soundEnabled = false,
  packing,
}: ShipmentDispatchPanelProps) {
  const formId = useId();
  const workspace = useTranslations("packing.workspace");
  const needsPacking =
    detail.order.status === OrderStatus.PAID && Boolean(packing);
  const t = useTranslations("packing.dispatch");
  const queryClient = useQueryClient();
  const integrationsQuery = useIntegrationSummariesQuery();
  const dispatchMutation = useDispatchShipmentMutation();

  const [selectedCourierId, setSelectedCourierId] = useState("");
  const [packages, setPackages] = useState<readonly DispatchPackageDraft[]>(
    () => [createDefaultPackageDraft("pkg-0")],
  );
  const [packageErrors, setPackageErrors] = useState<
    readonly PackageFieldErrors[]
  >([{}]);
  const [courierError, setCourierError] = useState<string | undefined>();
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [activeDispatchId, setActiveDispatchId] = useState<string | null>(null);

  const allIntegrations = integrationsQuery.data?.data ?? [];
  const orderIntegration = allIntegrations.find(
    (item) => item.id === detail.order.integrationId,
  );
  const eligibility = resolveEligibleCouriersForOrder({
    orderIntegration,
    orderIntegrationId: detail.order.integrationId,
    couriers: allIntegrations,
  });
  const activeCouriers = eligibility.eligibleCouriers;
  const isAllegroOrder =
    orderIntegration?.provider.toUpperCase() === "ALLEGRO" &&
    orderIntegration.status === IntegrationStatus.ACTIVE;

  const defaultCourier = eligibility.recommendedCourier;

  const effectiveCourierId =
    selectedCourierId && activeCouriers.some((c) => c.id === selectedCourierId)
      ? selectedCourierId
      : (defaultCourier?.id ?? "");

  const selectedCourier = activeCouriers.find(
    (c) => c.id === effectiveCourierId,
  );
  const isBoundCourierSelected =
    selectedCourier?.bindingMode === CourierBindingMode.MARKETPLACE_BOUND;
  const selectedCourierDescriptor = selectedCourier
    ? getCourierProviderDescriptor(selectedCourier.provider)
    : undefined;
  const supportsDeliveryProposals = Boolean(
    selectedCourierDescriptor?.supportsDeliveryProposals,
  );
  const wzaProposalsQuery = useWzaDeliveryProposalsQuery(
    detail.order.id,
    effectiveCourierId || undefined,
    supportsDeliveryProposals &&
      detail.order.status === OrderStatus.PACKED &&
      !detail.shipment,
  );

  const marketplaceConflict = parseOrderMarketplaceConflict(
    detail.order.metadata,
  );
  const codResolution = resolveCodAmountDue(detail.order, {
    supportedCurrencies: selectedCourier
      ? getCourierProviderDescriptor(selectedCourier.provider)
          .supportedCodCurrencies
      : undefined,
  });
  const isBlockedByConflict = Boolean(marketplaceConflict);
  const isBlockedByCod = codResolution.status === "BLOCKED";

  const dispatchStatusQuery = useShipmentDispatchStatusQuery(activeDispatchId);
  const dispatchStatus = dispatchStatusQuery.data;
  const lastSoundedStatusRef = useRef<string | null>(null);
  const lastSubmittedPayloadRef = useRef<string | null>(null);
  const [timedOutDispatchId, setTimedOutDispatchId] = useState<string | null>(
    null,
  );

  const processedMs = dispatchStatus?.processedAt
    ? new Date(dispatchStatus.processedAt).getTime()
    : Number.NaN;

  useEffect(() => {
    if (
      !activeDispatchId ||
      dispatchStatus?.status !== "PROCESSED" ||
      dispatchStatus.shipment !== null ||
      !Number.isFinite(processedMs)
    ) {
      return;
    }

    const remainingMs = Math.max(
      0,
      SHIPMENT_AWAIT_TIMEOUT_MS - (Date.now() - processedMs),
    );
    const timer = window.setTimeout(() => {
      setTimedOutDispatchId(activeDispatchId);
    }, remainingMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeDispatchId,
    dispatchStatus?.status,
    dispatchStatus?.shipment,
    processedMs,
  ]);

  const isDispatchTimedOut =
    Boolean(activeDispatchId) &&
    dispatchStatus?.status === "PROCESSED" &&
    dispatchStatus.shipment === null &&
    timedOutDispatchId === activeDispatchId;
  const isAwaitingShipment =
    dispatchStatus?.status === "PROCESSED" &&
    dispatchStatus.shipment === null &&
    !isDispatchTimedOut;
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
    onlyIndex?: number,
    onlyField?: DispatchPackageField,
  ): {
    readonly valid: boolean;
    readonly errors: readonly PackageFieldErrors[];
    readonly nextCourierError?: string;
  } => {
    const built = buildMultiPackagePayloads(packages);
    const nextCourierError =
      onlyIndex === undefined && !effectiveCourierId && !isAllegroOrder
        ? t("courierRequiredError")
        : undefined;

    let allValid = !nextCourierError;
    const nextErrors: PackageFieldErrors[] = built.map((pkg, idx) => {
      if (onlyIndex !== undefined && idx !== onlyIndex) {
        return packageErrors[idx] ?? {};
      }
      const result = validateDispatchShipmentPackage(pkg);
      if (!result.valid) {
        allValid = false;
      }
      const prevErr = packageErrors[idx] ?? {};
      const itemErr: PackageFieldErrors =
        onlyField && onlyField !== "root" ? { ...prevErr } : {};

      if (onlyField && onlyField !== "root") {
        const matchingIssue = !result.valid
          ? result.errors.find((issue) => issue.field === onlyField)
          : undefined;
        if (onlyField === "weight") {
          return {
            ...itemErr,
            weight: matchingIssue ? t("packageErrorWeight") : undefined,
          };
        }
        return {
          ...itemErr,
          [onlyField]: matchingIssue ? t("packageErrorDimension") : undefined,
        };
      }

      if (!result.valid) {
        const mapped: Record<string, string> = {};
        for (const issue of result.errors) {
          if (issue.field === "weight") {
            mapped.weight = t("packageErrorWeight");
          } else if (
            issue.field === "width" ||
            issue.field === "height" ||
            issue.field === "length"
          ) {
            mapped[issue.field] = t("packageErrorDimension");
          }
        }
        return mapped;
      }
      return {};
    });

    setPackageErrors(nextErrors);
    if (onlyIndex === undefined) {
      setCourierError(nextCourierError);
    }

    return {
      valid: allValid,
      errors: nextErrors,
      nextCourierError,
    };
  };

  const canAttemptDispatch =
    (detail.order.status === OrderStatus.PACKED || needsPacking) &&
    (activeCouriers.length > 0 || isAllegroOrder) &&
    !hasExistingShipment &&
    !isBlockedByConflict &&
    !isBlockedByCod;

  const isInFlight =
    Boolean(packing?.pending) ||
    Boolean(activeDispatchId && !dispatchStatus) ||
    dispatchMutation.isPending ||
    dispatchStatus?.status === "PENDING" ||
    dispatchStatus?.status === "PROCESSING" ||
    isAwaitingShipment;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !canAttemptDispatch ||
      isInFlight ||
      activeDispatchId ||
      (needsPacking && !packing?.ready)
    ) {
      return;
    }

    const { valid, errors, nextCourierError } = validateForm();
    if (!valid || (!effectiveCourierId && !isAllegroOrder)) {
      if (nextCourierError) {
        document.getElementById(FIELD_ELEMENT_IDS.courier)?.focus();
        return;
      }
      const firstErr = errors[0] ?? {};
      const firstInvalidField = FIELD_FOCUS_ORDER.find((field) =>
        Boolean(firstErr[field]),
      );
      if (firstInvalidField) {
        document.getElementById(FIELD_ELEMENT_IDS[firstInvalidField])?.focus();
      }
      return;
    }

    const builtPackages = buildMultiPackagePayloads(packages);
    for (const pkg of builtPackages) {
      if (!validateDispatchShipmentPackage(pkg).valid) {
        return;
      }
    }

    const requestPayload = {
      orderId: detail.order.id,
      ...(effectiveCourierId
        ? { courierIntegrationId: effectiveCourierId }
        : {}),
      packages: [...builtPackages],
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

    if (needsPacking && !(await packing?.pack())) return;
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
    setTimedOutDispatchId(null);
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
    Boolean(dispatchStatus?.shipment?.labelFormat);

  const canPackOnly =
    needsPacking &&
    !canAttemptDispatch &&
    !isBlockedByCod &&
    !isBlockedByConflict &&
    !integrationsQuery.isPending;
  const needsCheck = needsPacking && !packing?.ready;
  return (
    <>
      <Card
        className={
          hasExistingShipment || activeDispatchId
            ? "order-first print:hidden"
            : "print:hidden"
        }
      >
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Truck aria-hidden="true" className="size-4" />
            <span>{t("heading")}</span>
          </CardTitle>
          {hasExistingShipment || activeDispatchId ? (
            <CardDescription className="flex flex-wrap gap-2 text-sm text-foreground">
              <strong translate="no">
                {detail.order.orderNumber
                  ? `#${detail.order.orderNumber}`
                  : detail.order.externalOrderId}
              </strong>
              <span>
                {[
                  detail.order.deliveryAddress.name,
                  detail.order.pickupPointId ||
                    detail.order.deliveryAddress.city,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </CardDescription>
          ) : (
            canAttemptDispatch && (
              <CardDescription>{t("subtitle")}</CardDescription>
            )
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {detail.order.status === OrderStatus.DISPATCHED ||
          detail.order.status === OrderStatus.DELIVERED ? (
            <ShipmentSuccessBanner
              orderId={detail.order.id}
              heading={
                detail.order.status === OrderStatus.DELIVERED
                  ? t("alreadyDelivered")
                  : t("alreadyDispatched")
              }
              trackingNumber={trackingNumber}
              trackingUrl={trackingUrl}
              hasLabel={hasLabel}
            />
          ) : !needsPacking && detail.order.status !== OrderStatus.PACKED ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t("requiresPacked")}
            </p>
          ) : null}

          {(detail.order.status === OrderStatus.PACKED || needsPacking) &&
          !isBlockedByConflict &&
          !isBlockedByCod &&
          hasExistingShipment &&
          !activeDispatchId ? (
            <ShipmentSuccessBanner
              orderId={detail.order.id}
              variant={hasLabel ? "success" : "warning"}
              heading={
                hasLabel
                  ? t("labelReadyHeading")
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
            />
          ) : null}

          {(detail.order.status === OrderStatus.PACKED || needsPacking) &&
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

          {(detail.order.status === OrderStatus.PACKED || needsPacking) &&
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

          {hasExistingShipment ||
          activeDispatchId ? null : integrationsQuery.error ? (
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
            eligibility.missingBoundCourierForChannel ? (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
            >
              <Info
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
              />
              <div className="space-y-1">
                <p className="font-medium">
                  {t("missingBoundWzaTitle", {
                    channel: orderIntegration?.name ?? "Allegro",
                  })}
                </p>
                <p className="text-amber-900/90 dark:text-amber-200/90">
                  {activeCouriers.length > 0
                    ? t("missingBoundWzaWithFallback")
                    : t("missingBoundWzaNoFallback")}{" "}
                  <Link
                    href="/integrations"
                    className="font-medium underline underline-offset-2"
                  >
                    {t("configureIntegrationsLink")}
                  </Link>
                </p>
              </div>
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

          {canAttemptDispatch && !activeDispatchId ? (
            <ShipmentDispatchForm
              formId={formId}
              isAllegroOrder={isAllegroOrder}
              boundParentName={
                isBoundCourierSelected ? orderIntegration?.name : undefined
              }
              activeCouriers={activeCouriers}
              effectiveCourierId={effectiveCourierId}
              selectedCourier={selectedCourier}
              packages={packages}
              packageErrors={packageErrors}
              courierError={courierError}
              wzaProposals={wzaProposalsQuery.data}
              wzaProposalsLoading={wzaProposalsQuery.isPending}
              isInFlight={isInFlight}
              submitError={dispatchMutation.error}
              onSelectCourier={(value) => {
                setSelectedCourierId(value);
                setCourierError(undefined);
              }}
              onAddPackage={() => {
                if (packages.length >= MAX_DISPATCH_PACKAGES) {
                  return;
                }
                setPackages((prev) => [
                  ...prev,
                  createDefaultPackageDraft(`pkg-${Date.now()}-${prev.length}`),
                ]);
                setPackageErrors((prev) => [...prev, {}]);
              }}
              onRemovePackage={(index) => {
                if (packages.length <= 1) {
                  return;
                }
                setPackages((prev) => prev.filter((_, i) => i !== index));
                setPackageErrors((prev) => prev.filter((_, i) => i !== index));
              }}
              onChangePackageField={(index, field, value) => {
                setPackages((prev) =>
                  prev.map((pkg, i) =>
                    i === index ? { ...pkg, [field]: value } : pkg,
                  ),
                );
                if (
                  field === "weight" ||
                  field === "width" ||
                  field === "height" ||
                  field === "length"
                ) {
                  setPackageErrors((prev) =>
                    prev.map((err, i) =>
                      i === index ? { ...err, [field]: undefined } : err,
                    ),
                  );
                }
              }}
              onBlurPackageField={(index, field) => {
                validateForm(index, field);
              }}
              onSubmit={(event) => void handleSubmit(event)}
            />
          ) : null}

          {activeDispatchId &&
            !dispatchStatus &&
            !dispatchStatusQuery.isError && (
              <p role="status">{t("dispatchAccepted")}</p>
            )}
          {activeDispatchId && dispatchStatusQuery.isError && (
            <p role="alert">{t("statusError")}</p>
          )}
          {activeDispatchId && dispatchStatus ? (
            <ShipmentDispatchStatusCard
              orderId={detail.order.id}
              dispatchStatus={dispatchStatus}
              isAwaitingShipment={isAwaitingShipment}
              isDispatchComplete={isDispatchComplete}
              isDispatchTimedOut={isDispatchTimedOut}
              trackingNumber={trackingNumber}
              trackingUrl={trackingUrl}
              hasLabel={hasLabel}
              onStartFreshDispatchAttempt={handleStartFreshDispatchAttempt}
            />
          ) : null}
          {detail.order.status === OrderStatus.PACKED &&
            packing?.next &&
            !isInFlight &&
            !dispatchMutation.isError &&
            (!activeDispatchId || isDispatchComplete) && (
              <div className="flex justify-end">
                <Button type="button" variant="outline" onClick={packing.next}>
                  {workspace("next")} <ArrowRight aria-hidden="true" />
                </Button>
              </div>
            )}
        </CardContent>
      </Card>
      {!activeDispatchId && (canPackOnly || canAttemptDispatch) && (
        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 shadow-md print:hidden">
          <div className="min-w-36 flex-1 text-sm">
            {detail.order.orderNumber && (
              <strong className="mr-2 tabular-nums">
                #{detail.order.orderNumber}
              </strong>
            )}
            <span className="text-muted-foreground">
              {needsCheck
                ? workspace("checkFirst")
                : canAttemptDispatch
                  ? [selectedCourier?.name, t("idempotencyNote")]
                      .filter(Boolean)
                      .join(" · ")
                  : detail.order.customerName}
            </span>
          </div>
          {canAttemptDispatch ? (
            <Button
              type="submit"
              form={formId}
              disabled={isInFlight || needsCheck}
            >
              {isInFlight && (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              )}
              {packing?.pending
                ? workspace("markingPacked")
                : dispatchMutation.isPending
                  ? t("submittingDispatch")
                  : needsPacking
                    ? t("packAndLabel")
                    : t("submitDispatch")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={needsCheck || isInFlight}
              onClick={() => void packing?.pack()}
            >
              {workspace("markPackedButton")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
