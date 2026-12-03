"use client";

import { useMemo, useState } from "react";
import type {
  CreateProductVariantInput,
  ProductVariant,
  UpdateProductVariantRequest,
} from "@openbase/contracts";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly idPrefix: string;
  readonly submitLabel: string;
  readonly pendingLabel: string;
  readonly onCancel?: () => void;
  readonly cancelLabel?: string;
  readonly onSubmit: (values: VariantFormValues) => Promise<void> | void;
}

function parseOptionalFloat(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function VariantFormFields({
  mode,
  productName,
  productImageUrl,
  variant,
  isPending,
  error,
  idPrefix,
  submitLabel,
  pendingLabel,
  onCancel,
  cancelLabel,
  onSubmit,
}: VariantFormFieldsProps) {
  const t = useTranslations("products.variantForm");
  const tProducts = useTranslations("products");

  const [name, setName] = useState(variant?.name ?? "");
  const [sku, setSku] = useState(variant?.sku ?? "");
  const [ean, setEan] = useState(variant?.ean ?? "");
  const [imageUrl, setImageUrl] = useState(variant?.imageUrl ?? "");
  const [priceGross, setPriceGross] = useState(variant?.priceGross ?? "0.00");
  const [currency, setCurrency] = useState(variant?.currency ?? "PLN");
  const [vatRate, setVatRate] = useState(variant?.vatRate ?? "");
  const [initialStock, setInitialStock] = useState("0");
  const [initialStockExpiresAt, setInitialStockExpiresAt] = useState("");
  const [parameterRows, setParameterRows] = useState<
    VariantParameterEditorRow[]
  >(() => parseVariantParameters(variant?.attributes));
  const [showParamErrors, setShowParamErrors] = useState(false);

  const paramValidation = useMemo(
    () => validateParameterEditorRows(parameterRows),
    [parameterRows],
  );

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setShowParamErrors(true);

    const trimmedName = name.trim();
    const trimmedSku = sku.trim();
    const parsedPrice = Number.parseFloat(priceGross);
    const trimmedCurrency = currency.trim().toUpperCase() || "PLN";

    if (
      !trimmedName ||
      !trimmedSku ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0 ||
      !/^[A-Z]{3}$/.test(trimmedCurrency) ||
      !paramValidation.valid
    ) {
      return;
    }

    const parsedVat = parseOptionalFloat(vatRate);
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
        currency: trimmedCurrency,
        vatRate: parsedVat,
        attributes: paramValidation.attributes,
      },
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error ? (
        <ProblemAlert
          error={error}
          title={mode === "edit" ? t("editTitle") : t("createTitle")}
        />
      ) : null}

      <div className="flex items-center gap-3">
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
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-sku`} className="text-xs font-medium">
            {tProducts("form.sku")}
          </label>
          <Input
            id={`${idPrefix}-sku`}
            required
            spellCheck={false}
            autoComplete="off"
            placeholder={t("skuPlaceholder")}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            className="font-mono"
          />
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
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            required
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
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              max="100"
              placeholder="23"
              value={vatRate}
              onChange={(e) => setVatRate(e.target.value)}
              className="tabular-nums"
            />
          </div>
        </div>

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

      <div className="border-t pt-3">
        <VariantParametersEditor
          rows={parameterRows}
          validation={paramValidation}
          showErrors={showParamErrors}
          onChange={setParameterRows}
          idPrefix={idPrefix}
        />
      </div>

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
