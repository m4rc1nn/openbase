"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { AlertOctagon, ArrowRight, Info, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useHumanError } from "@/lib/api/use-human-error";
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
  readonly onEnsureOrderPacked?: () => Promise<boolean>;
  readonly hasNextOrder?: boolean;
  readonly onSelectNextOrder?: () => void;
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
  onEnsureOrderPacked,
  hasNextOrder = false,
  onSelectNextOrder,
}: ShipmentDispatchPanelProps) {
  const t = useTranslations("packing.dispatch");
  const { presentError } = useHumanError();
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
  const orderDeliveryMethodId =
    detail.order.metadata &&
    typeof detail.order.metadata === "object" &&
    "deliveryMethodId" in detail.order.metadata &&
    typeof detail.order.metadata["deliveryMethodId"] === "string"
      ? detail.order.metadata["deliveryMethodId"]
      : null;
  const eligibility = resolveEligibleCouriersForOrder({
    orderIntegration,
    orderIntegrationId: detail.order.integrationId,
    deliveryMethodId: orderDeliveryMethodId,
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
  const [isPackingBeforeDispatch, setIsPackingBeforeDispatch] = useState(false);
  const isPackAndDispatch =
    detail.order.status === OrderStatus.PAID && Boolean(onEnsureOrderPacked);
  const wzaProposalsQuery = useWzaDeliveryProposalsQuery(
    detail.order.id,
    effectiveCourierId || undefined,
    supportsDeliveryProposals &&
      (detail.order.status === OrderStatus.PACKED || isPackAndDispatch) &&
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
    (detail.order.status === OrderStatus.PACKED || isPackAndDispatch) &&
    (activeCouriers.length > 0 || isAllegroOrder) &&
    !hasExistingShipment &&
    !isBlockedByConflict &&
    !isBlockedByCod;

  const isInFlight =
    isPackingBeforeDispatch ||
    dispatchMutation.isPending ||
    dispatchStatus?.status === "PENDING" ||
    dispatchStatus?.status === "PROCESSING" ||
    isAwaitingShipment;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canAttemptDispatch || isInFlight) {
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

    const submitDispatch = () => {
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

    if (isPackAndDispatch && onEnsureOrderPacked) {
      setIsPackingBeforeDispatch(true);
      void onEnsureOrderPacked()
        .then((packed) => {
          if (packed) {
            submitDispatch();
          }
        })
        .finally(() => {
          setIsPackingBeforeDispatch(false);
        });
      return;
    }

    submitDispatch();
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

  const nextOrderAction =
    hasNextOrder && onSelectNextOrder ? (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onSelectNextOrder}
      >
        <span>{t("nextOrderButton")}</span>
        <ArrowRight aria-hidden="true" className="size-3.5" />
      </Button>
    ) : undefined;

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
        ) : detail.order.status !== OrderStatus.PACKED && !isPackAndDispatch ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("requiresPacked")}
          </p>
        ) : null}

        {detail.order.status === OrderStatus.PACKED &&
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
            extraAction={nextOrderAction}
          />
        ) : null}

        {(detail.order.status === OrderStatus.PACKED || isPackAndDispatch) &&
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

        {(detail.order.status === OrderStatus.PACKED || isPackAndDispatch) &&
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
              reason: presentError(integrationsQuery.error, {
                operationKind: "read",
              }).description,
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

        {canAttemptDispatch ? (
          <ShipmentDispatchForm
            isAllegroOrder={isAllegroOrder}
            isPackAndDispatch={isPackAndDispatch}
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
            activeDispatchId={activeDispatchId}
            isInFlight={isInFlight}
            isSubmitting={dispatchMutation.isPending}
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
            onSubmit={handleSubmit}
          />
        ) : null}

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
            handoverAction={nextOrderAction}
            onStartFreshDispatchAttempt={handleStartFreshDispatchAttempt}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
