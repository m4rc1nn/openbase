"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  OfferLinkFilter,
  type Integration,
  type MarketplaceOfferSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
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
import {
  useBulkPairMarketplaceOffersMutation,
  useInfiniteMarketplaceOffers,
} from "@/features/marketplace-offers/use-marketplace-offers-queries";
import { formatMoney } from "@/lib/formatters";
import { queryKeys } from "@/lib/query-keys";

export interface VariantOfferPickerDialogProps {
  readonly open: boolean;
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant: ProductVariant | null;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onLinked?: () => void;
}

interface VariantOfferPickerBodyProps {
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant: ProductVariant;
  readonly marketplaceIntegrations: readonly Integration[];
  readonly onClose: () => void;
  readonly onLinked?: () => void;
}

function VariantOfferPickerBody({
  productId,
  productName,
  productImageUrl,
  variant,
  marketplaceIntegrations,
  onClose,
  onLinked,
}: VariantOfferPickerBodyProps) {
  const locale = useLocale();
  const t = useTranslations("products.detail");
  const tPicker = useTranslations("products.offerPicker");
  const tPair = useTranslations("marketplaceOffers.pairDialog");
  const tOffersToasts = useTranslations("marketplaceOffers.toasts");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const queryClient = useQueryClient();
  const bulkPairMutation = useBulkPairMarketplaceOffersMutation();

  const [selectedIntegrationId, setSelectedIntegrationId] = useState("");
  const [search, setSearch] = useState("");
  const [showLinked, setShowLinked] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [selectedOfferIds, setSelectedOfferIds] = useState<readonly string[]>(
    [],
  );
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);
  const [initSourceOfferId, setInitSourceOfferId] = useState<string>("none");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const activeIntegrationId =
    selectedIntegrationId || (marketplaceIntegrations[0]?.id ?? "");
  const activeIntegration =
    marketplaceIntegrations.find((i) => i.id === activeIntegrationId) ??
    marketplaceIntegrations[0];

  const offersQuery = useInfiniteMarketplaceOffers({
    integrationId: activeIntegrationId || undefined,
    linkStatus: showLinked ? undefined : OfferLinkFilter.UNLINKED,
    publicationStatus: showInactive ? undefined : "ACTIVE",
    search: search.trim() || undefined,
    limit: 20,
  });

  const offers = useMemo(
    () => offersQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [offersQuery.data],
  );
  const summary = offersQuery.data?.pages[0]?.summary;

  const selectedOffers = useMemo(
    () => offers.filter((offer) => selectedOfferIds.includes(offer.id)),
    [offers, selectedOfferIds],
  );

  const selectedOffersWithStock = useMemo(
    () => selectedOffers.filter((offer) => offer.availableStock > 0),
    [selectedOffers],
  );

  const variantHasZeroStock =
    variant.totalOnHand === 0 && variant.totalReserved === 0;
  const canInitializeStock =
    variantHasZeroStock && selectedOffersWithStock.length > 0;

  const resolvedInitSourceOffer =
    canInitializeStock && initSourceOfferId !== "none"
      ? selectedOffersWithStock.find((o) => o.id === initSourceOfferId)
      : undefined;

  const toggleOfferSelection = (offer: MarketplaceOfferSummary) => {
    if (offer.linkedVariant) {
      return;
    }
    const exists = selectedOfferIds.includes(offer.id);
    const nextIds = exists
      ? selectedOfferIds.filter((id) => id !== offer.id)
      : [...selectedOfferIds, offer.id];
    setSelectedOfferIds(nextIds);
    setIdempotencyKey(crypto.randomUUID());

    if (!exists && offer.availableStock > 0 && variantHasZeroStock) {
      if (nextIds.length === 1) {
        setInitSourceOfferId(offer.id);
      } else if (initSourceOfferId === "none") {
        setInitSourceOfferId("none");
      }
    } else if (exists && initSourceOfferId === offer.id) {
      const remainingWithStock = offers.filter(
        (o) => nextIds.includes(o.id) && o.availableStock > 0,
      );
      setInitSourceOfferId(
        remainingWithStock.length === 1 && variantHasZeroStock
          ? (remainingWithStock[0]?.id ?? "none")
          : "none",
      );
    }
  };

  const handleLinkOffers = async () => {
    if (selectedOfferIds.length === 0) return;

    const result = await bulkPairMutation.mutateAsync({
      variantId: variant.id,
      offerIds: [...selectedOfferIds],
      syncStockEnabled,
      initializeLocalStockFromOfferId: resolvedInitSourceOffer?.id,
      idempotencyKey,
    });

    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.products.detail(productId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.marketplaceOffers.all(),
      }),
    ]);

    if (result.linkedCount > 0 || result.alreadyLinkedCount > 0) {
      toast.success(
        tOffersToasts("bulkPairedTitle"),
        tOffersToasts("bulkPairedDescription", {
          linked: result.linkedCount,
          alreadyLinked: result.alreadyLinkedCount,
          conflicts: result.conflictCount,
          failed: result.failedCount,
        }),
      );
      onLinked?.();
      onClose();
    } else {
      toast.error(
        tOffersToasts("bulkPairedTitle"),
        tOffersToasts("bulkPairedDescription", {
          linked: result.linkedCount,
          alreadyLinked: result.alreadyLinkedCount,
          conflicts: result.conflictCount,
          failed: result.failedCount,
        }),
      );
    }

    setSelectedOfferIds([]);
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
  };

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Link2 aria-hidden="true" className="size-4 text-muted-foreground" />
          <span>{tPicker("dialogTitle")}</span>
        </DialogTitle>
        <DialogDescription>
          {tPicker("dialogDescription", {
            productName,
            variantName: variant.name,
            sku: variant.sku,
          })}
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2.5">
          <EntityThumbnail
            src={variant.imageUrl ?? productImageUrl}
            alt={variant.name}
            size="sm"
          />
          <div className="min-w-0">
            <div className="truncate font-medium text-foreground">
              {variant.name}
            </div>
            <div
              translate="no"
              className="font-mono text-[11px] text-muted-foreground"
            >
              SKU: {variant.sku}
              {variant.ean ? ` · EAN: ${variant.ean}` : ""}
            </div>
          </div>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <div className="font-medium text-foreground">
            {formatMoney(variant.priceGross, variant.currency, locale)}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {tProducts("columns.sellable")}: {variant.totalSellable}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select
          value={activeIntegrationId}
          onValueChange={(val) => {
            setSelectedIntegrationId(val ?? "");
            setSelectedOfferIds([]);
            setInitSourceOfferId("none");
          }}
        >
          <SelectTrigger
            className="w-full sm:w-64"
            aria-label={t("integration")}
          >
            <SelectValue placeholder={t("integration")}>
              {activeIntegration ? activeIntegration.name : t("integration")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {marketplaceIntegrations.map((integration) => (
              <SelectItem key={integration.id} value={integration.id}>
                {integration.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={showInactive}
              onCheckedChange={(checked) => {
                setShowInactive(Boolean(checked));
                setSelectedOfferIds([]);
                setInitSourceOfferId("none");
              }}
            />
            <span>{tPicker("showInactive")}</span>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={showLinked}
              onCheckedChange={(checked) => {
                setShowLinked(Boolean(checked));
                setSelectedOfferIds([]);
                setInitSourceOfferId("none");
              }}
            />
            <span>{tPicker("showLinked")}</span>
          </label>
        </div>
      </div>

      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tPicker("searchPlaceholder")}
          className="pl-8"
          aria-label={tPicker("searchPlaceholder")}
          autoComplete="off"
        />
      </div>

      <div className="max-h-64 divide-y overflow-y-auto overscroll-contain rounded-md border">
        {offersQuery.isLoading ? (
          <p className="p-4 text-center text-xs text-muted-foreground">
            {tProducts("adjustDialog.loadingStock")}
          </p>
        ) : offers.length === 0 ? (
          <div className="space-y-2 p-4 text-center text-xs text-muted-foreground">
            {summary && summary.total === 0 && !search.trim() ? (
              <>
                <p>{tPicker("emptyTitle")}</p>
                <p>
                  {tPicker("emptyHint")}{" "}
                  <Link
                    href="/marketplace-offers"
                    className="font-medium text-foreground underline underline-offset-4"
                  >
                    {tPicker("openOffers")}
                  </Link>
                </p>
              </>
            ) : summary &&
              summary.total > 0 &&
              !showLinked &&
              !search.trim() ? (
              <>
                <p>{tPicker("allLinkedTitle")}</p>
                <p>{tPicker("allLinkedHint")}</p>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setShowLinked(true)}
                >
                  {tPicker("showLinkedButton")}
                </Button>
              </>
            ) : (
              <p>{tPicker("noMatchesTitle")}</p>
            )}
          </div>
        ) : (
          offers.map((offer) => {
            const isSelected = selectedOfferIds.includes(offer.id);
            const isLinkedToThisVariant =
              offer.linkedVariant?.variantId === variant.id;
            const isLinkedToOther = Boolean(
              offer.linkedVariant &&
              offer.linkedVariant.variantId !== variant.id,
            );
            const isDisabled = isLinkedToThisVariant || isLinkedToOther;

            return (
              <label
                key={offer.id}
                className={`flex w-full items-center gap-2.5 px-2.5 py-2 text-left text-xs transition-colors ${
                  isDisabled
                    ? "cursor-not-allowed opacity-70"
                    : "cursor-pointer hover:bg-muted/60"
                } ${isSelected ? "bg-muted/70" : ""}`}
              >
                <Checkbox
                  checked={isLinkedToThisVariant ? true : isSelected}
                  disabled={isDisabled}
                  onCheckedChange={() => toggleOfferSelection(offer)}
                  aria-label={offer.name}
                />
                <EntityThumbnail
                  src={offer.imageUrl}
                  alt={offer.name}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{offer.name}</div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span translate="no" className="font-mono">
                      #{offer.externalOfferId}
                    </span>
                    {offer.externalSku ? (
                      <span translate="no">SKU: {offer.externalSku}</span>
                    ) : null}
                    {offer.ean ? (
                      <span translate="no">EAN: {offer.ean}</span>
                    ) : null}
                    {offer.priceGross ? (
                      <span className="font-medium text-foreground tabular-nums">
                        {formatMoney(offer.priceGross, offer.currency, locale)}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <div className="flex items-center gap-1">
                    {offer.publicationStatus !== "ACTIVE" ? (
                      <Badge variant="outline" translate="no">
                        {offer.publicationStatus}
                      </Badge>
                    ) : null}
                    <Badge variant="outline" className="tabular-nums">
                      {tPicker("channelStock", { count: offer.availableStock })}
                    </Badge>
                  </div>
                  {isLinkedToThisVariant ? (
                    <Badge variant="secondary">
                      {tPicker("alreadyLinkedThisVariant")}
                    </Badge>
                  ) : isLinkedToOther && offer.linkedVariant ? (
                    <Badge variant="secondary">
                      {tPicker("linkedTo", {
                        name: `${offer.linkedVariant.productName} (${offer.linkedVariant.sku})`,
                      })}
                    </Badge>
                  ) : null}
                </div>
              </label>
            );
          })
        )}
      </div>

      {offersQuery.hasNextPage ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={offersQuery.isFetchingNextPage}
          onClick={() => void offersQuery.fetchNextPage()}
        >
          {tPicker("loadMore")}
        </Button>
      ) : null}

      {selectedOffers.length > 0 ? (
        <div className="space-y-2.5 rounded-md border bg-muted/30 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{tPicker("summaryTitle")}</span>
            <Badge variant="outline" className="tabular-nums">
              {tPicker("selectedCount", { count: selectedOffers.length })}
            </Badge>
          </div>
          <ul className="space-y-1 text-[11px] text-muted-foreground">
            {selectedOffers.map((offer) => (
              <li
                key={offer.id}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate">{offer.name}</span>
                <span
                  translate="no"
                  className="shrink-0 font-mono tabular-nums"
                >
                  #{offer.externalOfferId} ({offer.availableStock})
                </span>
              </li>
            ))}
          </ul>

          <label className="flex items-center gap-2">
            <Checkbox
              checked={syncStockEnabled}
              onCheckedChange={(checked) =>
                setSyncStockEnabled(Boolean(checked))
              }
            />
            <span>{tPair("syncStock")}</span>
          </label>

          {canInitializeStock ? (
            <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
              <div className="font-medium text-foreground">
                {tPicker("initSourceLabel")}
              </div>
              <Select
                value={initSourceOfferId}
                onValueChange={(val) => setInitSourceOfferId(val ?? "none")}
              >
                <SelectTrigger className="w-full bg-background">
                  <SelectValue>
                    {resolvedInitSourceOffer
                      ? `#${resolvedInitSourceOffer.externalOfferId} — ${resolvedInitSourceOffer.availableStock} (${resolvedInitSourceOffer.name})`
                      : tPicker("initSkipOption")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {tPicker("initSkipOption")}
                  </SelectItem>
                  {selectedOffersWithStock.map((offer) => (
                    <SelectItem key={offer.id} value={offer.id}>
                      #{offer.externalOfferId} — {offer.availableStock} (
                      {offer.name})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {tPair("initializeLocalStockWarning")}
              </p>
            </div>
          ) : null}

          {bulkPairMutation.error ? (
            <ProblemAlert
              error={bulkPairMutation.error}
              title={t("linkOffer")}
            />
          ) : null}
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        <Button
          type="button"
          disabled={bulkPairMutation.isPending || selectedOffers.length === 0}
          onClick={() => void handleLinkOffers()}
        >
          {tPicker("linkSelectedButton", { count: selectedOffers.length })}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function VariantOfferPickerDialog({
  open,
  productId,
  productName,
  productImageUrl,
  variant,
  marketplaceIntegrations,
  onOpenChange,
  onLinked,
}: VariantOfferPickerDialogProps) {
  return (
    <Dialog open={open && Boolean(variant)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && variant ? (
          <VariantOfferPickerBody
            key={variant.id}
            productId={productId}
            productName={productName}
            productImageUrl={productImageUrl}
            variant={variant}
            marketplaceIntegrations={marketplaceIntegrations}
            onClose={() => onOpenChange(false)}
            onLinked={onLinked}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
