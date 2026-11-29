"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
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
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useCreateProductMutation } from "./use-products-queries";

export interface ProductFormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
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
  const [sku, setSku] = useState("");
  const [ean, setEan] = useState("");
  const [variantName, setVariantName] = useState("");
  const [priceGross, setPriceGross] = useState("0.00");
  const [initialStock, setInitialStock] = useState("0");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPrice = Number.parseFloat(priceGross);
    const parsedStock = Number.parseInt(initialStock, 10);

    await createMutation.mutateAsync({
      name: name.trim(),
      category: category.trim() || undefined,
      variants: [
        {
          sku: sku.trim(),
          ean: ean.trim() || undefined,
          name: variantName.trim() || name.trim(),
          priceGross: Number.isFinite(parsedPrice) ? parsedPrice : 0,
          initialStock:
            Number.isFinite(parsedStock) && parsedStock > 0
              ? parsedStock
              : undefined,
        },
      ],
    });

    setName("");
    setCategory("");
    setSku("");
    setEan("");
    setVariantName("");
    setPriceGross("0.00");
    setInitialStock("0");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {createMutation.error ? (
            <ProblemAlert error={createMutation.error} title={t("title")} />
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium" htmlFor="product-name">
                {t("name")}
              </label>
              <Input
                id="product-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="product-sku">
                {t("sku")}
              </label>
              <Input
                id="product-sku"
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="product-ean">
                {t("ean")}
              </label>
              <Input
                id="product-ean"
                value={ean}
                onChange={(e) => setEan(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label
                className="text-sm font-medium"
                htmlFor="product-variant-name"
              >
                {t("variantName")}
              </label>
              <Input
                id="product-variant-name"
                value={variantName}
                placeholder={name || "Default"}
                onChange={(e) => setVariantName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="product-category">
                {t("category")}
              </label>
              <Input
                id="product-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="product-price">
                {t("priceGross")}
              </label>
              <Input
                id="product-price"
                type="number"
                step="0.01"
                min="0"
                required
                value={priceGross}
                onChange={(e) => setPriceGross(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label
                className="text-sm font-medium"
                htmlFor="product-initial-stock"
              >
                {t("initialStock")}
              </label>
              <Input
                id="product-initial-stock"
                type="number"
                min="0"
                step="1"
                value={initialStock}
                onChange={(e) => setInitialStock(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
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
