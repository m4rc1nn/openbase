"use client";

import { useMemo, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { useInfiniteProducts } from "@/features/products/use-products-queries";
import {
  useBulkPairMarketplaceOffersMutation,
  usePairMarketplaceOfferMutation,
} from "./use-marketplace-offers-queries";

export interface PairOfferDialogProps {
  readonly offer: MarketplaceOfferSummary | null;
  readonly offers?: readonly MarketplaceOfferSummary[];
  readonly onClose: () => void;
  readonly onCompleted?: () => void;
}

export function PairOfferDialog({
  offer,
  offers = [],
  onClose,
  onCompleted,
}: PairOfferDialogProps) {
  const t = useTranslations("marketplaceOffers.pairDialog");
  const tOffers = useTranslations("marketplaceOffers");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const pairMutation = usePairMarketplaceOfferMutation();
  const bulkPairMutation = useBulkPairMarketplaceOffersMutation();

  const targetOffers = useMemo(
    () => (offers.length > 0 ? offers : offer ? [offer] : []),
    [offer, offers],
  );
  const isBulk = targetOffers.length > 1;
  const singleOffer = targetOffers.length === 1 ? targetOffers[0] : null;

  const [search, setSearch] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);
  const [initializeLocalStock, setInitializeLocalStock] = useState(false);
  const [initSourceOfferId, setInitSourceOfferId] = useState<string>("none");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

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

  const selectedVariant = variants.find((v) => v.id === selectedVariantId);
  const unlinkedTargetOffers = useMemo(
    () => targetOffers.filter((item) => !item.linkedVariant),
    [targetOffers],
  );
  const offersWithStock = useMemo(
    () =>
      (isBulk ? unlinkedTargetOffers : targetOffers).filter(
        (item) => item.availableStock > 0,
      ),
    [isBulk, targetOffers, unlinkedTargetOffers],
  );

  const variantHasZeroStock = Boolean(
    selectedVariant &&
    selectedVariant.totalOnHand === 0 &&
    selectedVariant.totalReserved === 0,
  );
  const canInitializeStock = Boolean(
    variantHasZeroStock && offersWithStock.length > 0,
  );

  const handleSelectVariant = (variant: (typeof variants)[number]) => {
    setSelectedVariantId(variant.id);
    setIdempotencyKey(crypto.randomUUID());
    const hasZero = variant.totalOnHand === 0 && variant.totalReserved === 0;
    if (singleOffer) {
      setInitializeLocalStock(
        Boolean(singleOffer.availableStock > 0 && hasZero),
      );
    } else {
      const bulkOffersWithStock = unlinkedTargetOffers.filter(
        (o) => o.availableStock > 0,
      );
      setInitSourceOfferId(
        hasZero && bulkOffersWithStock.length === 1
          ? (bulkOffersWithStock[0]?.id ?? "none")
          : "none",
      );
    }
  };

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetOffers.length === 0 || !selectedVariantId) return;

    if (singleOffer) {
      await pairMutation.mutateAsync({
        offerId: singleOffer.id,
        payload: {
          variantId: selectedVariantId,
          syncStockEnabled,
          initializeLocalStock: canInitializeStock
            ? initializeLocalStock
            : false,
          idempotencyKey,
        },
      });
      toast.success(tOffers("toasts.pairedTitle"));
    } else {
      const result = await bulkPairMutation.mutateAsync({
        variantId: selectedVariantId,
        offerIds: targetOffers.map((item) => item.id),
        syncStockEnabled,
        initializeLocalStockFromOfferId:
          canInitializeStock && initSourceOfferId !== "none"
            ? initSourceOfferId
            : undefined,
        idempotencyKey,
      });

      if (result.linkedCount > 0 || result.alreadyLinkedCount > 0) {
        toast.success(
          tOffers("toasts.bulkPairedTitle"),
          tOffers("toasts.bulkPairedDescription", {
            linked: result.linkedCount,
            alreadyLinked: result.alreadyLinkedCount,
            conflicts: result.conflictCount,
            failed: result.failedCount,
          }),
        );
      } else {
        toast.error(
          tOffers("toasts.bulkPairedTitle"),
          tOffers("toasts.bulkPairedDescription", {
            linked: result.linkedCount,
            alreadyLinked: result.alreadyLinkedCount,
            conflicts: result.conflictCount,
            failed: result.failedCount,
          }),
        );
      }
    }

    setSelectedVariantId("");
    setInitializeLocalStock(false);
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
    onCompleted?.();
    onClose();
  };

  const activeError = pairMutation.error ?? bulkPairMutation.error;
  const isSubmitting = pairMutation.isPending || bulkPairMutation.isPending;

  return (
    <Dialog
      open={targetOffers.length > 0}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {isBulk
              ? t("bulkTitle", { count: targetOffers.length })
              : t("title")}
          </DialogTitle>
          <DialogDescription>
            {singleOffer
              ? `${singleOffer.name} (${singleOffer.externalOfferId})`
              : isBulk
                ? t("bulkSummary", {
                    unlinked: unlinkedTargetOffers.length,
                    linked: targetOffers.length - unlinkedTargetOffers.length,
                  })
                : ""}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handlePair} className="min-w-0 space-y-4">
          {activeError ? (
            <ProblemAlert error={activeError} title={t("title")} />
          ) : null}

          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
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
              const isAlreadyLinkedToSingleOffer = Boolean(
                singleOffer?.linkedVariant?.variantId === v.id,
              );
              return (
                <button
                  key={v.id}
                  type="button"
                  disabled={isAlreadyLinkedToSingleOffer}
                  onClick={() => handleSelectVariant(v)}
                  className={`flex w-full items-center justify-between gap-3 rounded-md border p-2.5 text-left text-sm transition-colors ${
                    isAlreadyLinkedToSingleOffer
                      ? "cursor-not-allowed border-transparent opacity-60"
                      : isSelected
                        ? "border-primary bg-primary/10"
                        : "border-transparent hover:bg-muted/50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      {v.productName}
                      {v.name && v.name !== v.productName ? ` · ${v.name}` : ""}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">
                      {v.sku}
                      {v.ean ? ` · EAN: ${v.ean}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <Badge variant="outline">Sellable: {v.totalSellable}</Badge>
                    {isAlreadyLinkedToSingleOffer ? (
                      <Badge variant="secondary">
                        {t("alreadyLinkedBadge")}
                      </Badge>
                    ) : v.listingsCount > 0 ? (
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

          {canInitializeStock && singleOffer ? (
            <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
              <label className="flex items-center gap-2 font-medium">
                <Checkbox
                  checked={initializeLocalStock}
                  onCheckedChange={(checked) => {
                    setInitializeLocalStock(Boolean(checked));
                    setIdempotencyKey(crypto.randomUUID());
                  }}
                />
                <span>
                  {t("initializeLocalStock", {
                    count: singleOffer.availableStock,
                  })}
                </span>
              </label>
              <p className="pl-6 text-[11px] text-muted-foreground">
                {t("initializeLocalStockWarning")}
              </p>
            </div>
          ) : null}

          {canInitializeStock && isBulk ? (
            <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
              <div className="font-medium text-foreground">
                {t("initSourceLabel")}
              </div>
              <Select
                value={initSourceOfferId}
                onValueChange={(val) => {
                  setInitSourceOfferId(val ?? "none");
                  setIdempotencyKey(crypto.randomUUID());
                }}
              >
                <SelectTrigger className="w-full bg-background">
                  <SelectValue>
                    {(() => {
                      const selectedInitOffer = offersWithStock.find(
                        (item) => item.id === initSourceOfferId,
                      );
                      return selectedInitOffer
                        ? `#${selectedInitOffer.externalOfferId} — ${selectedInitOffer.availableStock} szt. (${selectedInitOffer.name})`
                        : t("initSkipOption");
                    })()}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("initSkipOption")}</SelectItem>
                  {offersWithStock.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      #{item.externalOfferId} — {item.availableStock} szt. (
                      {item.name})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {t("initializeLocalStockWarning")}
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={!selectedVariantId || isSubmitting}>
              {isSubmitting
                ? t("pairing")
                : isBulk
                  ? t("confirmBulk", { count: targetOffers.length })
                  : t("pairSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
