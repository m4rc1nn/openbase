"use client";

import type { FormEvent } from "react";
import type {
  DispatchPackageField,
  IntegrationSummary,
} from "@openbase/contracts";
import { Loader2, SlidersHorizontal } from "lucide-react";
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

export interface PackageFieldErrors {
  readonly courier?: string;
  readonly weight?: string;
  readonly width?: string;
  readonly height?: string;
  readonly length?: string;
}

export interface ShipmentDispatchFormProps {
  readonly isAllegroOrder: boolean;
  readonly activeCouriers: readonly IntegrationSummary[];
  readonly effectiveCourierId: string;
  readonly selectedCourier: IntegrationSummary | undefined;
  readonly weight: string;
  readonly width: string;
  readonly height: string;
  readonly length: string;
  readonly fieldErrors: PackageFieldErrors;
  readonly activeDispatchId: string | null;
  readonly isInFlight: boolean;
  readonly isSubmitting: boolean;
  readonly submitError: Error | null;
  readonly onSelectCourier: (courierId: string) => void;
  readonly onChangeWeight: (value: string) => void;
  readonly onChangeWidth: (value: string) => void;
  readonly onChangeHeight: (value: string) => void;
  readonly onChangeLength: (value: string) => void;
  readonly onBlurField: (field: DispatchPackageField) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function ShipmentDispatchForm({
  isAllegroOrder,
  activeCouriers,
  effectiveCourierId,
  selectedCourier,
  weight,
  width,
  height,
  length,
  fieldErrors,
  activeDispatchId,
  isInFlight,
  isSubmitting,
  submitError,
  onSelectCourier,
  onChangeWeight,
  onChangeWidth,
  onChangeHeight,
  onChangeLength,
  onBlurField,
  onSubmit,
}: ShipmentDispatchFormProps) {
  const t = useTranslations("packing.dispatch");
  const hasPackageError = Boolean(
    fieldErrors.weight ||
    fieldErrors.width ||
    fieldErrors.height ||
    fieldErrors.length,
  );

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {isAllegroOrder ? (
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
            {isAllegroOrder ? t("fallbackCourierLabel") : t("courierLabel")}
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
              aria-invalid={fieldErrors.courier ? "true" : "false"}
              aria-describedby={
                fieldErrors.courier ? "packing-courier-error" : undefined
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
          {fieldErrors.courier ? (
            <p
              id="packing-courier-error"
              role="alert"
              className="text-xs text-destructive"
            >
              {fieldErrors.courier}
            </p>
          ) : null}
        </div>
      ) : null}

      <details
        open={hasPackageError ? true : undefined}
        className="rounded-lg border bg-muted/20 p-3"
      >
        <summary className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          <span>{t("packageOverrideToggle")}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">
            {weight} kg
          </span>
        </summary>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="pkg-weight"
              className="block text-sm font-medium text-foreground"
            >
              {t("weightLabel")} <span aria-hidden="true">*</span>
            </label>
            <p id="pkg-weight-hint" className="text-xs text-muted-foreground">
              {t("weightHint")}
            </p>
            <Input
              id="pkg-weight"
              name="weight"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="1,0…"
              required
              value={weight}
              onChange={(event) => onChangeWeight(event.target.value)}
              onBlur={() => onBlurField("weight")}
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
              inputMode="decimal"
              autoComplete="off"
              placeholder="35…"
              value={width}
              onChange={(event) => onChangeWidth(event.target.value)}
              onBlur={() => onBlurField("width")}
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
              inputMode="decimal"
              autoComplete="off"
              placeholder="19…"
              value={height}
              onChange={(event) => onChangeHeight(event.target.value)}
              onBlur={() => onBlurField("height")}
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
              inputMode="decimal"
              autoComplete="off"
              placeholder="40…"
              value={length}
              onChange={(event) => onChangeLength(event.target.value)}
              onBlur={() => onBlurField("length")}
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
      </details>

      {submitError ? (
        <ProblemAlert
          error={submitError}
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
              <span>{t("submitDispatch")}</span>
            )}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
