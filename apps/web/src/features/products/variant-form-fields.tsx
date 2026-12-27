"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  CreateProductVariantInput,
  ProductVariant,
  UpdateProductVariantRequest,
} from "@openbase/contracts";
import { Check, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useFeatureFlags } from "@/components/layout/auth-context";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  formatMoney,
  formatPercent,
  parseDecimalInput,
} from "@/lib/formatters";
import { generateVariantSku } from "@/lib/sku-generator";
import { cn } from "@/lib/utils";
import { computeVariantMargin } from "./margin";
import {
  parseVariantParameters,
  validateParameterEditorRows,
  type VariantParameterEditorRow,
} from "./variant-parameters";
import { VariantParametersEditor } from "./variant-parameters-editor";

export interface VariantFormValues {
  readonly createPayload: CreateProductVariantInput;
  readonly updatePayload: UpdateProductVariantRequest;
}

export interface VariantFormFieldsProps {
  readonly mode: "create" | "edit";
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant?: ProductVariant | null;
  readonly duplicateSource?: ProductVariant | null;
  readonly existingSkus?: readonly string[];
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly idPrefix: string;
  readonly submitLabel: string;
  readonly pendingLabel: string;
  readonly onCancel?: () => void;
  readonly cancelLabel?: string;
  readonly stickyDialogLayout?: boolean;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onSubmit: (values: VariantFormValues) => Promise<void> | void;
}

function parseOptionalFloat(raw: string): number | null {
  const parsed = parseDecimalInput(raw);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

export function VariantFormFields({
  mode,
  productName,
  productImageUrl,
  variant,
  duplicateSource = null,
  existingSkus = [],
  isPending,
  error,
  idPrefix,
  submitLabel,
  pendingLabel,
  onCancel,
  cancelLabel,
  stickyDialogLayout = false,
  onDirtyChange,
  onSubmit,
}: VariantFormFieldsProps) {
  const t = useTranslations("products.variantForm");
  const tProducts = useTranslations("products");
  const tParams = useTranslations("products.variantParameters");
  const locale = useLocale();
  const { purchaseCost: purchaseCostEnabled } = useFeatureFlags();

  const source = mode === "edit" ? variant : duplicateSource;
  const [name, setName] = useState(source?.name ?? "");
  const [sku, setSku] = useState(() =>
    mode === "create"
      ? generateVariantSku(
          productName,
          duplicateSource?.name ?? "",
          existingSkus,
        )
      : (variant?.sku ?? ""),
  );
  const [skuManuallyEdited, setSkuManuallyEdited] = useState(
    () => mode === "edit",
  );
  const [ean, setEan] = useState(mode === "edit" ? (variant?.ean ?? "") : "");
  const [imageUrl, setImageUrl] = useState(source?.imageUrl ?? "");
  const [priceGross, setPriceGross] = useState(source?.priceGross ?? "0.00");
  const [purchasePriceGross, setPurchasePriceGross] = useState(
    source?.purchasePriceGross ?? "",
  );
  const [currency, setCurrency] = useState(source?.currency ?? "PLN");
  const [vatRate, setVatRate] = useState(source?.vatRate ?? "");
  const [initialStock, setInitialStock] = useState("0");
  const [initialStockExpiresAt, setInitialStockExpiresAt] = useState("");
  const [parameterRows, setParameterRows] = useState<
    VariantParameterEditorRow[]
  >(() => parseVariantParameters(source?.attributes));
  const [showParamErrors, setShowParamErrors] = useState(false);
  const [isParametersOpen, setIsParametersOpen] = useState(false);

  const paramValidation = useMemo(
    () => validateParameterEditorRows(parameterRows),
    [parameterRows],
  );

  const marginSummary = useMemo(
    () =>
      purchaseCostEnabled
        ? computeVariantMargin(priceGross, purchasePriceGross)
        : null,
    [purchaseCostEnabled, priceGross, purchasePriceGross],
  );

  const baselineParamSignature = useMemo(
    () =>
      JSON.stringify(
        parseVariantParameters(source?.attributes).map((r) => [
          r.key,
          r.name,
          r.value,
        ]),
      ),
    [source?.attributes],
  );
  const currentParamSignature = useMemo(
    () => JSON.stringify(parameterRows.map((r) => [r.key, r.name, r.value])),
    [parameterRows],
  );
  const isDirty = useMemo(() => {
    if (mode !== "edit") {
      return (
        name !== (source?.name ?? "") ||
        ean !== "" ||
        priceGross !== (source?.priceGross ?? "0.00") ||
        purchasePriceGross !== (source?.purchasePriceGross ?? "")
      );
    }
    return (
      name !== (source?.name ?? "") ||
      sku !== (variant?.sku ?? "") ||
      ean !== (variant?.ean ?? "") ||
      imageUrl !== (source?.imageUrl ?? "") ||
      priceGross !== (source?.priceGross ?? "0.00") ||
      purchasePriceGross !== (source?.purchasePriceGross ?? "") ||
      currency !== (source?.currency ?? "PLN") ||
      vatRate !== (source?.vatRate ?? "") ||
      currentParamSignature !== baselineParamSignature
    );
  }, [
    baselineParamSignature,
    currency,
    currentParamSignature,
    ean,
    imageUrl,
    mode,
    name,
    priceGross,
    purchasePriceGross,
    sku,
    source?.currency,
    source?.imageUrl,
    source?.name,
    source?.priceGross,
    source?.purchasePriceGross,
    source?.vatRate,
    variant?.ean,
    variant?.sku,
    vatRate,
  ]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setShowParamErrors(true);

    if (!paramValidation.valid) {
      setIsParametersOpen(true);
    }

    const trimmedName = name.trim();
    const trimmedSku = sku.trim();
    const parsedPrice = parseDecimalInput(priceGross);
    const trimmedCurrency = currency.trim().toUpperCase() || "PLN";

    if (
      !trimmedName ||
      !trimmedSku ||
      parsedPrice === null ||
      parsedPrice < 0 ||
      !/^[A-Z]{3}$/.test(trimmedCurrency) ||
      !paramValidation.valid
    ) {
      return;
    }

    const parsedVat = parseOptionalFloat(vatRate);
    const parsedPurchasePrice = purchaseCostEnabled
      ? parseOptionalFloat(purchasePriceGross)
      : null;
    const parsedInitialStock = Number.parseInt(initialStock, 10);
    const hasInitialStock =
      Number.isFinite(parsedInitialStock) && parsedInitialStock > 0;
    const trimmedExpiry = initialStockExpiresAt.trim();

    await onSubmit({
      createPayload: {
        name: trimmedName,
        sku: trimmedSku,
        ean: ean.trim() || undefined,
        imageUrl: imageUrl.trim() || undefined,
        priceGross: parsedPrice,
        ...(purchaseCostEnabled && parsedPurchasePrice !== null
          ? { purchasePriceGross: parsedPurchasePrice }
          : {}),
        currency: trimmedCurrency,
        vatRate: parsedVat ?? undefined,
        attributes: paramValidation.attributes,
        initialStock: hasInitialStock ? parsedInitialStock : undefined,
        ...(hasInitialStock && trimmedExpiry.length > 0
          ? { initialStockExpiresAt: trimmedExpiry }
          : {}),
      },
      updatePayload: {
        name: trimmedName,
        sku: trimmedSku,
        ean: ean.trim() || null,
        imageUrl: imageUrl.trim() || null,
        priceGross: parsedPrice,
        ...(purchaseCostEnabled
          ? { purchasePriceGross: parsedPurchasePrice }
          : {}),
        currency: trimmedCurrency,
        vatRate: parsedVat,
        attributes: paramValidation.attributes,
      },
    });
  };

  const formBody = (
    <div className="space-y-4">
      {error ? (
        <ProblemAlert
          error={error}
          title={
            mode === "edit"
              ? t("editTitle")
              : duplicateSource
                ? t("duplicateTitle")
                : t("createTitle")
          }
        />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor={`${idPrefix}-name`} className="text-xs font-medium">
            {tProducts("form.variantName")}
          </label>
          <Input
            id={`${idPrefix}-name`}
            required
            autoComplete="off"
            placeholder={t("namePlaceholder")}
            value={name}
            onChange={(e) => {
              const nextName = e.target.value;
              setName(nextName);
              if (mode === "create" && !skuManuallyEdited) {
                setSku(generateVariantSku(productName, nextName, existingSkus));
              }
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-sku`} className="text-xs font-medium">
            {tProducts("form.sku")}
          </label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`${idPrefix}-sku`}
              required
              spellCheck={false}
              autoComplete="off"
              placeholder={t("skuPlaceholder")}
              value={sku}
              onChange={(e) => {
                const nextSku = e.target.value;
                setSku(nextSku);
                if (mode === "create") {
                  setSkuManuallyEdited(nextSku.trim().length > 0);
                }
              }}
              className="font-mono"
            />
            {mode === "create" ? (
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                className="shrink-0"
                title={tProducts("form.regenerateSku")}
                aria-label={tProducts("form.regenerateSku")}
                onClick={() => {
                  setSkuManuallyEdited(false);
                  setSku(generateVariantSku(productName, name, existingSkus));
                }}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-ean`} className="text-xs font-medium">
            {tProducts("form.ean")}
          </label>
          <Input
            id={`${idPrefix}-ean`}
            spellCheck={false}
            autoComplete="off"
            placeholder="5901234567890"
            value={ean}
            onChange={(e) => setEan(e.target.value)}
            className="font-mono"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-price`} className="text-xs font-medium">
            {t("priceGrossLabel")}
          </label>
          <Input
            id={`${idPrefix}-price`}
            type="text"
            inputMode="decimal"
            required
            placeholder="0.00"
            value={priceGross}
            onChange={(e) => setPriceGross(e.target.value)}
            className="tabular-nums"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label
              htmlFor={`${idPrefix}-currency`}
              className="text-xs font-medium"
            >
              {t("currencyLabel")}
            </label>
            <Input
              id={`${idPrefix}-currency`}
              required
              maxLength={3}
              spellCheck={false}
              autoComplete="off"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={`${idPrefix}-vat`} className="text-xs font-medium">
              {t("vatRateLabel")}
            </label>
            <Input
              id={`${idPrefix}-vat`}
              type="text"
              inputMode="decimal"
              placeholder="23"
              value={vatRate}
              onChange={(e) => setVatRate(e.target.value)}
              className="tabular-nums"
            />
          </div>
        </div>

        {purchaseCostEnabled ? (
          <div className="space-y-1">
            <label
              htmlFor={`${idPrefix}-purchase-price`}
              className="text-xs font-medium"
            >
              {t("purchasePriceGrossLabel")}
            </label>
            <Input
              id={`${idPrefix}-purchase-price`}
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              value={purchasePriceGross}
              onChange={(e) => setPurchasePriceGross(e.target.value)}
              className="tabular-nums"
            />
          </div>
        ) : null}

        {purchaseCostEnabled && marginSummary ? (
          <div
            data-testid="variant-margin-summary"
            className={cn(
              "sm:col-span-2 lg:col-span-3 text-xs tabular-nums",
              marginSummary.isLossOrZero
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
            )}
          >
            {t("estimatedMarginSummary", {
              profit: `${marginSummary.profitPerUnit > 0 ? "+" : ""}${formatMoney(
                marginSummary.profitPerUnit,
                currency.trim().toUpperCase() || "PLN",
                locale,
              )}`,
              margin:
                marginSummary.marginPercent !== null
                  ? formatPercent(marginSummary.marginPercent, locale)
                  : "—",
            })}
          </div>
        ) : null}

        {mode === "create" ? (
          <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2 lg:col-span-3">
            <div className="space-y-1">
              <label
                htmlFor={`${idPrefix}-initial-stock`}
                className="text-xs font-medium"
              >
                {tProducts("form.initialStock")}
              </label>
              <Input
                id={`${idPrefix}-initial-stock`}
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                value={initialStock}
                onChange={(e) => setInitialStock(e.target.value)}
                className="tabular-nums"
              />
              <p className="text-[11px] text-muted-foreground">
                {t("initialStockHint")}
              </p>
            </div>
            {Number.parseInt(initialStock, 10) > 0 ? (
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-initial-stock-expiry`}
                  className="text-xs font-medium"
                >
                  {tProducts("form.initialStockExpiresAt")}
                </label>
                <Input
                  id={`${idPrefix}-initial-stock-expiry`}
                  type="date"
                  value={initialStockExpiresAt}
                  onChange={(e) => setInitialStockExpiresAt(e.target.value)}
                  className="tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  {tProducts("expiry.expiryDateHint")}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-3 border-t pt-3">
        <EntityThumbnail
          src={imageUrl.trim() || productImageUrl}
          alt={name || productName}
          size="md"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <label htmlFor={`${idPrefix}-image`} className="text-xs font-medium">
            {tProducts("detail.imageUrl")}
          </label>
          <Input
            id={`${idPrefix}-image`}
            type="url"
            autoComplete="off"
            placeholder="https://…"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
          />
        </div>
      </div>

      <div className="border-t pt-3">
        <button
          type="button"
          aria-expanded={isParametersOpen}
          aria-controls={`${idPrefix}-parameters-panel`}
          onClick={() => setIsParametersOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-xs font-semibold text-foreground hover:text-foreground/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex items-center gap-2">
            {isParametersOpen ? (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-3.5" />
            )}
            <span>{tParams("heading")}</span>
            <Badge
              variant="secondary"
              className="px-1.5 py-0 text-[11px] tabular-nums"
            >
              {parameterRows.length}
            </Badge>
          </span>
        </button>

        {isParametersOpen ? (
          <div id={`${idPrefix}-parameters-panel`} className="mt-3">
            <VariantParametersEditor
              rows={parameterRows}
              validation={paramValidation}
              showErrors={showParamErrors}
              onChange={setParameterRows}
              idPrefix={idPrefix}
              hideHeading
            />
          </div>
        ) : null}
      </div>
    </div>
  );

  if (stickyDialogLayout) {
    return (
      <form
        onSubmit={handleSubmit}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <DialogBody>{formBody}</DialogBody>
        <DialogFooter>
          {onCancel && cancelLabel ? (
            <Button type="button" variant="outline" onClick={onCancel}>
              {cancelLabel}
            </Button>
          ) : null}
          <Button type="submit" disabled={isPending}>
            <Check aria-hidden="true" className="size-3.5" />
            <span>{isPending ? pendingLabel : submitLabel}</span>
          </Button>
        </DialogFooter>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {formBody}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {onCancel && cancelLabel ? (
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            {cancelLabel}
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={isPending}>
          <Check aria-hidden="true" className="size-3.5" />
          <span>{isPending ? pendingLabel : submitLabel}</span>
        </Button>
      </div>
    </form>
  );
}
