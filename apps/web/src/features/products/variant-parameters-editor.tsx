"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  createEmptyParameterRow,
  slugifyParameterKey,
  type ParameterRowsValidationResult,
  type VariantParameterEditorRow,
} from "./variant-parameters";

const PARAMETER_SUGGESTIONS: ReadonlyArray<{
  readonly key: string;
  readonly labelKey: "color" | "size" | "material" | "weight" | "dimensions";
}> = [
  { key: "color", labelKey: "color" },
  { key: "size", labelKey: "size" },
  { key: "material", labelKey: "material" },
  { key: "weight", labelKey: "weight" },
  { key: "dimensions", labelKey: "dimensions" },
];

export interface VariantParametersEditorProps {
  readonly rows: readonly VariantParameterEditorRow[];
  readonly validation: ParameterRowsValidationResult;
  readonly showErrors: boolean;
  readonly onChange: (rows: VariantParameterEditorRow[]) => void;
  readonly idPrefix: string;
  readonly hideHeading?: boolean;
}

export function VariantParametersEditor({
  rows,
  validation,
  showErrors,
  onChange,
  idPrefix,
  hideHeading = false,
}: VariantParametersEditorProps) {
  const t = useTranslations("products.variantParameters");

  const existingKeys = new Set(rows.map((r) => r.key.trim().toLowerCase()));
  const availableSuggestions = PARAMETER_SUGGESTIONS.filter(
    (item) => !existingKeys.has(item.key),
  );

  const handleAddEmpty = () => {
    onChange([...rows, createEmptyParameterRow()]);
  };

  const handleAddSuggestion = (key: string, displayName: string) => {
    if (existingKeys.has(key)) return;
    onChange([
      ...rows,
      createEmptyParameterRow({ key, name: displayName, value: "" }),
    ]);
  };

  const handleNameChange = (id: string, nextName: string) => {
    onChange(
      rows.map((row) => {
        if (row.id !== id) return row;
        return {
          ...row,
          name: nextName,
          key: row.keyTouched ? row.key : slugifyParameterKey(nextName),
        };
      }),
    );
  };

  const handleKeyChange = (id: string, nextKey: string) => {
    onChange(
      rows.map((row) =>
        row.id === id
          ? { ...row, key: nextKey.toLowerCase(), keyTouched: true }
          : row,
      ),
    );
  };

  const handleValueChange = (id: string, nextValue: string) => {
    onChange(
      rows.map((row) => (row.id === id ? { ...row, value: nextValue } : row)),
    );
  };

  const handleRemove = (id: string) => {
    onChange(rows.filter((row) => row.id !== id));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {hideHeading ? null : (
            <div className="text-xs font-semibold text-foreground">
              {t("heading")}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">{t("hint")}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleAddEmpty}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{t("addButton")}</span>
        </Button>
      </div>

      {validation.tooMany ? (
        <p role="alert" className="text-xs text-destructive">
          {t("errors.tooMany")}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_2rem] gap-2 px-0.5 text-[11px] font-medium text-muted-foreground sm:grid">
            <span>{t("columns.name")}</span>
            <span>{t("columns.value")}</span>
            <span>{t("columns.key")}</span>
            <span className="sr-only">{t("removeAria")}</span>
          </div>

          {rows.map((row, idx) => {
            const errs = validation.rowErrors[row.id];
            const showRowErrors = showErrors || errs?.key === "keyDuplicate";
            const keyError = showRowErrors ? errs?.key : undefined;
            const nameError = showErrors ? errs?.name : undefined;
            const valueError = showErrors ? errs?.value : undefined;

            return (
              <div
                key={row.id}
                className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/15 p-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_2rem] sm:items-start sm:border-0 sm:bg-transparent sm:p-0"
              >
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-param-name-${idx}`}
                    className="block text-[11px] font-medium text-muted-foreground sm:hidden"
                  >
                    {t("columns.name")}
                  </label>
                  <Input
                    id={`${idPrefix}-param-name-${idx}`}
                    aria-label={t("columns.name")}
                    placeholder={t("placeholders.name")}
                    value={row.name}
                    autoComplete="off"
                    aria-invalid={Boolean(nameError)}
                    onChange={(e) => handleNameChange(row.id, e.target.value)}
                    className={cn(
                      "h-8 text-xs",
                      nameError && "border-destructive",
                    )}
                  />
                  {nameError ? (
                    <p className="text-[11px] text-destructive">
                      {t(`errors.${nameError}`)}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-param-val-${idx}`}
                    className="block text-[11px] font-medium text-muted-foreground sm:hidden"
                  >
                    {t("columns.value")}
                  </label>
                  <Input
                    id={`${idPrefix}-param-val-${idx}`}
                    aria-label={t("columns.value")}
                    placeholder={t("placeholders.value")}
                    value={row.value}
                    autoComplete="off"
                    aria-invalid={Boolean(valueError)}
                    onChange={(e) => handleValueChange(row.id, e.target.value)}
                    className={cn(
                      "h-8 text-xs",
                      valueError && "border-destructive",
                    )}
                  />
                  {valueError ? (
                    <p className="text-[11px] text-destructive">
                      {t(`errors.${valueError}`)}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-param-key-${idx}`}
                    className="block text-[11px] font-medium text-muted-foreground sm:hidden"
                  >
                    {t("columns.key")}
                  </label>
                  <Input
                    id={`${idPrefix}-param-key-${idx}`}
                    aria-label={t("columns.key")}
                    placeholder={t("placeholders.key")}
                    value={row.key}
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={Boolean(keyError)}
                    onChange={(e) => handleKeyChange(row.id, e.target.value)}
                    className={cn(
                      "h-8 font-mono text-xs text-muted-foreground",
                      keyError && "border-destructive text-foreground",
                    )}
                  />
                  {keyError ? (
                    <p className="text-[11px] text-destructive">
                      {t(`errors.${keyError}`)}
                    </p>
                  ) : null}
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    aria-label={t("removeAria")}
                    title={t("removeAria")}
                    onClick={() => handleRemove(row.id)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {availableSuggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">
            {t("suggestionsLabel")}
          </span>
          {availableSuggestions.map((item) => {
            const label = t(`suggestions.${item.labelKey}`);
            return (
              <Button
                key={item.key}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => handleAddSuggestion(item.key, label)}
                className="h-6 px-2 text-[11px]"
              >
                <Plus aria-hidden="true" className="size-3" />
                <span>{label}</span>
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
