"use client";

import type { FormEvent } from "react";
import type {
  DeliveryProposalsResponse,
  DispatchPackageField,
  IntegrationSummary,
} from "@openbase/contracts";
import { getCourierProviderDescriptor } from "@openbase/integrations-core/eligibility";
import { Loader2, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MAX_DISPATCH_PACKAGES,
  type DispatchPackageDraft,
} from "./packing-state";

export interface PackageFieldErrors {
  readonly courier?: string;
  readonly weight?: string;
  readonly width?: string;
  readonly height?: string;
  readonly length?: string;
}

export interface ShipmentDispatchFormProps {
  readonly isAllegroOrder: boolean;
  readonly isPackAndDispatch?: boolean;
  readonly boundParentName?: string;
  readonly activeCouriers: readonly IntegrationSummary[];
  readonly effectiveCourierId: string;
  readonly selectedCourier: IntegrationSummary | undefined;
  readonly packages: readonly DispatchPackageDraft[];
  readonly packageErrors: readonly PackageFieldErrors[];
  readonly courierError?: string;
  readonly wzaProposals?: DeliveryProposalsResponse;
  readonly wzaProposalsLoading?: boolean;
  readonly activeDispatchId: string | null;
  readonly isInFlight: boolean;
  readonly isSubmitting: boolean;
  readonly submitError: Error | null;
  readonly onSelectCourier: (courierId: string) => void;
  readonly onAddPackage: () => void;
  readonly onRemovePackage: (index: number) => void;
  readonly onChangePackageField: (
    index: number,
    field: keyof Omit<DispatchPackageDraft, "id">,
    value: string,
  ) => void;
  readonly onBlurPackageField: (
    index: number,
    field: DispatchPackageField,
  ) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function ShipmentDispatchForm({
  isAllegroOrder,
  isPackAndDispatch = false,
  boundParentName,
  activeCouriers,
  effectiveCourierId,
  selectedCourier,
  packages,
  packageErrors,
  courierError,
  wzaProposals,
  wzaProposalsLoading = false,
  activeDispatchId,
  isInFlight,
  isSubmitting,
  submitError,
  onSelectCourier,
  onAddPackage,
  onRemovePackage,
  onChangePackageField,
  onBlurPackageField,
  onSubmit,
}: ShipmentDispatchFormProps) {
  const t = useTranslations("packing.dispatch");
  const isWzaSelected = Boolean(
    selectedCourier &&
    getCourierProviderDescriptor(selectedCourier.provider)
      .supportsDeliveryProposals,
  );
  const hasAnyPackageError = packageErrors.some(
    (err) => err.weight || err.width || err.height || err.length,
  );
  const firstPackage = packages[0];
  const matchedWzaOption = wzaProposals?.suggestedInput.deliveryMethodId
    ? wzaProposals.deliveryOptions.find(
        (opt) =>
          opt.deliveryMethodId === wzaProposals.suggestedInput.deliveryMethodId,
      )
    : wzaProposals?.deliveryOptions[0];

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {isAllegroOrder && !isWzaSelected ? (
        <div
          role="note"
          className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-900 dark:text-blue-200"
        >
          {t("allegroPriorityHint")}
        </div>
      ) : null}

      {activeCouriers.length > 0 ? (
        <div className="space-y-1.5">
          <label
            htmlFor="packing-courier-select"
            className="block text-sm font-medium text-foreground"
          >
            {isAllegroOrder && !isWzaSelected
              ? t("fallbackCourierLabel")
              : t("courierLabel")}
          </label>
          <Select
            value={effectiveCourierId}
            onValueChange={(value) => {
              if (value) {
                onSelectCourier(value);
              }
            }}
            disabled={isInFlight}
          >
            <SelectTrigger
              id="packing-courier-select"
              className="w-full"
              aria-invalid={courierError ? "true" : "false"}
              aria-describedby={
                courierError ? "packing-courier-error" : undefined
              }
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
          {boundParentName ? (
            <p className="text-xs text-muted-foreground">
              {t("boundCourierAccountHint", { channel: boundParentName })}
            </p>
          ) : null}
          {courierError ? (
            <p
              id="packing-courier-error"
              role="alert"
              className="text-xs text-destructive"
            >
              {courierError}
            </p>
          ) : null}
        </div>
      ) : null}

      {isWzaSelected ? (
        <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
          {wzaProposalsLoading ? (
            <p className="text-muted-foreground">{t("wzaLoadingProposals")}</p>
          ) : matchedWzaOption ? (
            <>
              <p className="font-medium text-foreground">
                {t("wzaMatchedOption", {
                  name: matchedWzaOption.name ?? "Wysyłam z Allegro",
                  carrier: matchedWzaOption.carrierId ?? "ALLEGRO",
                })}
              </p>
              {packages.length > 1 && !wzaProposals?.supportsMultiPackage ? (
                <p className="text-amber-700 dark:text-amber-300">
                  {t("wzaSeparateShipmentsHint")}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      <details
        open={hasAnyPackageError || packages.length > 1 ? true : undefined}
        className="rounded-lg border bg-muted/20 p-3"
      >
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs font-medium text-foreground">
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          <span>{t("packageOverrideToggle")}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">
            {packages.length > 1
              ? t("packagesCountSummary", { count: packages.length })
              : `${firstPackage?.weight ?? "1.0"} kg`}
          </span>
        </summary>

        <div className="mt-3 space-y-4">
          {packages.map((pkg, index) => {
            const errs = packageErrors[index] ?? {};
            const suffix = index === 0 ? "" : `-${index}`;
            const weightId = `pkg-weight${suffix}`;
            const widthId = `pkg-width${suffix}`;
            const heightId = `pkg-height${suffix}`;
            const lengthId = `pkg-length${suffix}`;
            const typeId = `pkg-type${suffix}`;
            const textId = `pkg-text${suffix}`;

            return (
              <div
                key={pkg.id}
                className="space-y-3 rounded-md border bg-background p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {t("packageItemHeading", { index: index + 1 })}
                  </span>
                  {packages.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={isInFlight}
                      onClick={() => onRemovePackage(index)}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                      <span>{t("removePackage")}</span>
                    </Button>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={weightId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("weightLabel")} <span aria-hidden="true">*</span>
                    </label>
                    <p
                      id={`${weightId}-hint`}
                      className="text-xs text-muted-foreground"
                    >
                      {t("weightHint")}
                    </p>
                    <Input
                      id={weightId}
                      name={`weight${suffix}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="1,0…"
                      required
                      value={pkg.weight}
                      onChange={(event) =>
                        onChangePackageField(
                          index,
                          "weight",
                          event.target.value,
                        )
                      }
                      onBlur={() => onBlurPackageField(index, "weight")}
                      aria-invalid={errs.weight ? "true" : "false"}
                      aria-describedby={
                        errs.weight
                          ? `${weightId}-hint ${weightId}-err`
                          : `${weightId}-hint`
                      }
                      disabled={isInFlight}
                    />
                    {errs.weight ? (
                      <p
                        id={`${weightId}-err`}
                        className="text-xs text-destructive"
                      >
                        {errs.weight}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={typeId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("packageTypeLabel")}
                    </label>
                    <Select
                      value={pkg.type}
                      onValueChange={(value) => {
                        if (value) {
                          onChangePackageField(index, "type", value);
                        }
                      }}
                      disabled={isInFlight}
                    >
                      <SelectTrigger id={typeId} className="w-full">
                        <SelectValue>
                          {t(`packageTypes.${pkg.type}`)}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PACKAGE">
                          {t("packageTypes.PACKAGE")}
                        </SelectItem>
                        <SelectItem value="DOX">
                          {t("packageTypes.DOX")}
                        </SelectItem>
                        <SelectItem value="PALLET">
                          {t("packageTypes.PALLET")}
                        </SelectItem>
                        <SelectItem value="OTHER">
                          {t("packageTypes.OTHER")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={widthId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("widthLabel")}
                    </label>
                    <p
                      id={`${widthId}-hint`}
                      className="text-xs text-muted-foreground"
                    >
                      {t("dimensionsHint")}
                    </p>
                    <Input
                      id={widthId}
                      name={`width${suffix}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="35…"
                      value={pkg.width}
                      onChange={(event) =>
                        onChangePackageField(index, "width", event.target.value)
                      }
                      onBlur={() => onBlurPackageField(index, "width")}
                      aria-invalid={errs.width ? "true" : "false"}
                      aria-describedby={
                        errs.width
                          ? `${widthId}-hint ${widthId}-err`
                          : `${widthId}-hint`
                      }
                      disabled={isInFlight}
                    />
                    {errs.width ? (
                      <p
                        id={`${widthId}-err`}
                        className="text-xs text-destructive"
                      >
                        {errs.width}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={heightId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("heightLabel")}
                    </label>
                    <Input
                      id={heightId}
                      name={`height${suffix}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="19…"
                      value={pkg.height}
                      onChange={(event) =>
                        onChangePackageField(
                          index,
                          "height",
                          event.target.value,
                        )
                      }
                      onBlur={() => onBlurPackageField(index, "height")}
                      aria-invalid={errs.height ? "true" : "false"}
                      aria-describedby={
                        errs.height ? `${heightId}-err` : `${widthId}-hint`
                      }
                      disabled={isInFlight}
                    />
                    {errs.height ? (
                      <p
                        id={`${heightId}-err`}
                        className="text-xs text-destructive"
                      >
                        {errs.height}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={lengthId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("lengthLabel")}
                    </label>
                    <Input
                      id={lengthId}
                      name={`length${suffix}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="40…"
                      value={pkg.length}
                      onChange={(event) =>
                        onChangePackageField(
                          index,
                          "length",
                          event.target.value,
                        )
                      }
                      onBlur={() => onBlurPackageField(index, "length")}
                      aria-invalid={errs.length ? "true" : "false"}
                      aria-describedby={
                        errs.length ? `${lengthId}-err` : `${widthId}-hint`
                      }
                      disabled={isInFlight}
                    />
                    {errs.length ? (
                      <p
                        id={`${lengthId}-err`}
                        className="text-xs text-destructive"
                      >
                        {errs.length}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={textId}
                      className="block text-sm font-medium text-foreground"
                    >
                      {t("textOnLabelInputLabel")}
                    </label>
                    <Input
                      id={textId}
                      name={`textOnLabel${suffix}`}
                      type="text"
                      maxLength={100}
                      autoComplete="off"
                      placeholder={t("textOnLabelInputPlaceholder")}
                      value={pkg.textOnLabel}
                      onChange={(event) =>
                        onChangePackageField(
                          index,
                          "textOnLabel",
                          event.target.value,
                        )
                      }
                      disabled={isInFlight}
                    />
                  </div>
                </div>
              </div>
            );
          })}

          {packages.length < MAX_DISPATCH_PACKAGES ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isInFlight}
              onClick={onAddPackage}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{t("addPackage")}</span>
            </Button>
          ) : null}
        </div>
      </details>

      {submitError ? (
        <ProblemAlert
          error={submitError}
          operationKind="dispatch"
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
          <span className="text-xs text-muted-foreground">
            {t("idempotencyNote")}
          </span>
          <Button type="submit" disabled={isInFlight}>
            {isSubmitting ? (
              <>
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                <span>{t("submittingDispatch")}</span>
              </>
            ) : (
              <span>
                {isPackAndDispatch
                  ? t("packAndDispatchButton")
                  : t("submitDispatch")}
              </span>
            )}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
