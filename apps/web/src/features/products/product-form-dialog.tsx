"use client";

import { useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseDecimalInput } from "@/lib/formatters";
import { generateVariantSku } from "@/lib/sku-generator";
import { useCreateProductMutation } from "./use-products-queries";

export interface ProductFormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface InitialVariantDraft {
  readonly id: string;
  readonly name: string;
  readonly sku: string;
  readonly skuManuallyEdited: boolean;
  readonly ean: string;
  readonly priceGross: string;
  readonly currency: string;
  readonly initialStock: string;
  readonly initialStockExpiresAt: string;
}

function createEmptyVariantDraft(index: number): InitialVariantDraft {
  return {
    id: `init-var-${index}-${Date.now()}`,
    name: "",
    sku: "",
    skuManuallyEdited: false,
    ean: "",
    priceGross: "0.00",
    currency: "PLN",
    initialStock: "0",
    initialStockExpiresAt: "",
  };
}

export function ProductFormDialog({
  open,
  onOpenChange,
}: ProductFormDialogProps) {
  const t = useTranslations("products.form");
  const tCommon = useTranslations("common");
  const createMutation = useCreateProductMutation();

  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [variants, setVariants] = useState<InitialVariantDraft[]>(() => [
    createEmptyVariantDraft(0),
  ]);

  const recomputeUneditedSkus = (
    nextProductName: string,
    drafts: InitialVariantDraft[],
  ): InitialVariantDraft[] => {
    const taken: string[] = [];
    for (const draft of drafts) {
      if (draft.skuManuallyEdited && draft.sku.trim().length > 0) {
        taken.push(draft.sku.trim());
      }
    }
    return drafts.map((draft) => {
      if (draft.skuManuallyEdited) {
        return draft;
      }
      const generated = generateVariantSku(nextProductName, draft.name, taken);
      if (generated.length > 0) {
        taken.push(generated);
      }
      return { ...draft, sku: generated };
    });
  };

  const handleProductNameChange = (nextName: string) => {
    setName(nextName);
    setVariants((prev) => recomputeUneditedSkus(nextName, prev));
  };

  const updateVariantField = (
    id: string,
    field: keyof Omit<InitialVariantDraft, "id" | "skuManuallyEdited">,
    value: string,
  ) => {
    setVariants((prev) => {
      const updated = prev.map((v) => {
        if (v.id !== id) return v;
        if (field === "sku") {
          return {
            ...v,
            sku: value,
            skuManuallyEdited: value.trim().length > 0,
          };
        }
        return { ...v, [field]: value };
      });
      if (field === "name") {
        return recomputeUneditedSkus(name, updated);
      }
      return updated;
    });
  };

  const handleRegenerateSku = (id: string) => {
    setVariants((prev) => {
      const reset = prev.map((v) =>
        v.id === id ? { ...v, skuManuallyEdited: false } : v,
      );
      return recomputeUneditedSkus(name, reset);
    });
  };

  const handleAddVariant = () => {
    setVariants((prev) =>
      recomputeUneditedSkus(name, [
        ...prev,
        createEmptyVariantDraft(prev.length),
      ]),
    );
  };

  const handleRemoveVariant = (id: string) => {
    setVariants((prev) =>
      prev.length > 1 ? prev.filter((v) => v.id !== id) : prev,
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedProductName = name.trim();
    if (!trimmedProductName) return;

    await createMutation.mutateAsync({
      name: trimmedProductName,
      category: category.trim() || undefined,
      description: description.trim() || undefined,
      variants: variants.map((v) => {
        const parsedPrice = parseDecimalInput(v.priceGross);
        const parsedStock = Number.parseInt(v.initialStock, 10);
        const trimmedCurrency = v.currency.trim().toUpperCase();
        const hasInitialStock = Number.isFinite(parsedStock) && parsedStock > 0;
        const trimmedExpiry = v.initialStockExpiresAt.trim();
        return {
          sku: v.sku.trim(),
          ean: v.ean.trim() || undefined,
          name: v.name.trim() || trimmedProductName,
          priceGross:
            parsedPrice !== null && parsedPrice >= 0 ? parsedPrice : 0,
          currency: /^[A-Z]{3}$/.test(trimmedCurrency)
            ? trimmedCurrency
            : "PLN",
          initialStock: hasInitialStock ? parsedStock : undefined,
          ...(hasInitialStock && trimmedExpiry.length > 0
            ? { initialStockExpiresAt: trimmedExpiry }
            : {}),
        };
      }),
    });

    setName("");
    setCategory("");
    setDescription("");
    setVariants([createEmptyVariantDraft(0)]);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 border-b px-4 py-3.5 pr-12">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
            {createMutation.error ? (
              <ProblemAlert error={createMutation.error} title={t("title")} />
            ) : null}

            <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              <div className="text-xs font-semibold text-muted-foreground">
                {t("coreSection")}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="product-name">
                    {t("name")}
                  </label>
                  <Input
                    id="product-name"
                    required
                    autoComplete="off"
                    value={name}
                    onChange={(e) => handleProductNameChange(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    className="text-xs font-medium"
                    htmlFor="product-category"
                  >
                    {t("category")}
                  </label>
                  <Input
                    id="product-category"
                    autoComplete="off"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label
                    className="text-xs font-medium"
                    htmlFor="product-description"
                  >
                    {t("descriptionLabel")}
                  </label>
                  <Textarea
                    id="product-description"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted-foreground">
                  {variants.length === 1
                    ? t("initialVariantSection")
                    : t("variantsSection", { count: variants.length })}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleAddVariant}
                >
                  <Plus aria-hidden="true" className="size-3.5" />
                  <span>{t("addAnotherVariant")}</span>
                </Button>
              </div>

              {variants.map((variant, index) => (
                <div
                  key={variant.id}
                  className="space-y-3 rounded-lg border p-3"
                >
                  {variants.length > 1 ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("variantNumber", { index: index + 1 })}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("removeVariant")}
                        onClick={() => handleRemoveVariant(variant.id)}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </Button>
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        className="text-xs font-medium"
                        htmlFor={`product-variant-name-${index}`}
                      >
                        {t("variantName")}
                      </label>
                      <Input
                        id={`product-variant-name-${index}`}
                        autoComplete="off"
                        value={variant.name}
                        placeholder={name || t("defaultVariantPlaceholder")}
                        onChange={(e) =>
                          updateVariantField(variant.id, "name", e.target.value)
                        }
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        className="text-xs font-medium"
                        htmlFor={`product-sku-${index}`}
                      >
                        {t("sku")}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          id={`product-sku-${index}`}
                          required
                          spellCheck={false}
                          autoComplete="off"
                          value={variant.sku}
                          onChange={(e) =>
                            updateVariantField(
                              variant.id,
                              "sku",
                              e.target.value,
                            )
                          }
                          className="font-mono"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-lg"
                          className="shrink-0"
                          title={t("regenerateSku")}
                          aria-label={t("regenerateSku")}
                          onClick={() => handleRegenerateSku(variant.id)}
                        >
                          <RefreshCw aria-hidden="true" className="size-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label
                        className="text-xs font-medium"
                        htmlFor={`product-ean-${index}`}
                      >
                        {t("ean")}
                      </label>
                      <Input
                        id={`product-ean-${index}`}
                        spellCheck={false}
                        autoComplete="off"
                        value={variant.ean}
                        onChange={(e) =>
                          updateVariantField(variant.id, "ean", e.target.value)
                        }
                        className="font-mono"
                      />
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
                      <div className="space-y-1">
                        <label
                          className="text-xs font-medium"
                          htmlFor={`product-price-${index}`}
                        >
                          {t("priceGross")}
                        </label>
                        <Input
                          id={`product-price-${index}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          required
                          value={variant.priceGross}
                          onChange={(e) =>
                            updateVariantField(
                              variant.id,
                              "priceGross",
                              e.target.value,
                            )
                          }
                          className="tabular-nums"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          className="text-xs font-medium"
                          htmlFor={`product-currency-${index}`}
                        >
                          {t("currency")}
                        </label>
                        <Input
                          id={`product-currency-${index}`}
                          maxLength={3}
                          spellCheck={false}
                          autoComplete="off"
                          value={variant.currency}
                          onChange={(e) =>
                            updateVariantField(
                              variant.id,
                              "currency",
                              e.target.value.toUpperCase(),
                            )
                          }
                          className="font-mono uppercase"
                        />
                      </div>
                    </div>

                    <div className="space-y-1 sm:col-span-2">
                      <label
                        className="text-xs font-medium"
                        htmlFor={`product-initial-stock-${index}`}
                      >
                        {t("initialStock")}
                      </label>
                      <Input
                        id={`product-initial-stock-${index}`}
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={variant.initialStock}
                        onChange={(e) =>
                          updateVariantField(
                            variant.id,
                            "initialStock",
                            e.target.value,
                          )
                        }
                        className="tabular-nums"
                      />
                    </div>

                    {Number.parseInt(variant.initialStock, 10) > 0 ? (
                      <div className="space-y-1 sm:col-span-2">
                        <label
                          className="text-xs font-medium"
                          htmlFor={`product-initial-stock-expiry-${index}`}
                        >
                          {t("initialStockExpiresAt")}
                        </label>
                        <Input
                          id={`product-initial-stock-expiry-${index}`}
                          type="date"
                          value={variant.initialStockExpiresAt}
                          onChange={(e) =>
                            updateVariantField(
                              variant.id,
                              "initialStockExpiresAt",
                              e.target.value,
                            )
                          }
                          className="tabular-nums"
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <DialogFooter className="mx-0 mb-0 shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
