"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import type { MarketplaceOfferSummary } from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useInfiniteProducts } from "@/features/products/use-products-queries";
import { usePairMarketplaceOfferMutation } from "./use-marketplace-offers-queries";

export interface PairOfferDialogProps {
  readonly offer: MarketplaceOfferSummary | null;
  readonly onClose: () => void;
}

export function PairOfferDialog({ offer, onClose }: PairOfferDialogProps) {
  const t = useTranslations("marketplaceOffers.pairDialog");
  const tCommon = useTranslations("common");
  const pairMutation = usePairMarketplaceOfferMutation();

  const [search, setSearch] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);

  const productsQuery = useInfiniteProducts({
    search: search.trim() || undefined,
    limit: 20,
  });

  const variants = (
    productsQuery.data?.pages.flatMap((p) => p.data) ?? []
  ).flatMap((p) =>
    p.variants.map((v) => ({
      ...v,
      productName: p.name,
    })),
  );

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offer || !selectedVariantId) return;

    await pairMutation.mutateAsync({
      offerId: offer.id,
      payload: {
        variantId: selectedVariantId,
        syncStockEnabled,
      },
    });
    setSelectedVariantId("");
    onClose();
  };

  return (
    <Dialog open={Boolean(offer)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {offer ? `${offer.name} (${offer.externalOfferId})` : ""}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handlePair} className="space-y-4">
          {pairMutation.error ? (
            <ProblemAlert error={pairMutation.error} title={t("title")} />
          ) : null}

          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="pl-8"
            />
          </div>

          <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border p-2">
            {variants.map((v) => {
              const isSelected = selectedVariantId === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVariantId(v.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-md border p-2.5 text-left text-sm transition-colors ${
                    isSelected
                      ? "border-primary bg-primary/10"
                      : "border-transparent hover:bg-muted/50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{v.productName}</div>
                    <div className="font-mono text-xs text-muted-foreground">
                      {v.sku}
                      {v.ean ? ` · EAN: ${v.ean}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <Badge variant="outline">Sellable: {v.totalSellable}</Badge>
                    {v.listingsCount > 0 ? (
                      <Badge variant="secondary">
                        {v.listingsCount} linked
                      </Badge>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={syncStockEnabled}
              onCheckedChange={(checked) =>
                setSyncStockEnabled(Boolean(checked))
              }
            />
            <span>{t("syncStock")}</span>
          </label>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!selectedVariantId || pairMutation.isPending}
            >
              {pairMutation.isPending ? t("pairing") : t("pairSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
