"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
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
import { useCreateProductMutation } from "./use-products-queries";

export interface ProductFormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface InitialVariantDraft {
  readonly id: string;
  readonly name: string;
  readonly sku: string;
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

  const updateVariantField = (
    id: string,
    field: keyof Omit<InitialVariantDraft, "id">,
    value: string,
  ) => {
    setVariants((prev) =>
      prev.map((v) => (v.id === id ? { ...v, [field]: value } : v)),
    );
  };

  const handleAddVariant = () => {
    setVariants((prev) => [...prev, createEmptyVariantDraft(prev.length)]);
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
        const parsedPrice = Number.parseFloat(v.priceGross);
        const parsedStock = Number.parseInt(v.initialStock, 10);
        const trimmedCurrency = v.currency.trim().toUpperCase();
        const hasInitialStock = Number.isFinite(parsedStock) && parsedStock > 0;
        const trimmedExpiry = v.initialStockExpiresAt.trim();
        return {
          sku: v.sku.trim(),
          ean: v.ean.trim() || undefined,
          name: v.name.trim() || trimmedProductName,
          priceGross: Number.isFinite(parsedPrice) ? parsedPrice : 0,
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
                    onChange={(e) => setName(e.target.value)}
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
                      <Input
                        id={`product-sku-${index}`}
                        required
                        spellCheck={false}
                        autoComplete="off"
                        value={variant.sku}
                        onChange={(e) =>
                          updateVariantField(variant.id, "sku", e.target.value)
                        }
                        className="font-mono"
                      />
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

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div className="col-span-2 space-y-1">
                        <label
                          className="text-xs font-medium"
                          htmlFor={`product-price-${index}`}
                        >
                          {t("priceGross")}
                        </label>
                        <Input
                          id={`product-price-${index}`}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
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
