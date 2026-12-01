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

export interface ProductOfferPickerProps {
  readonly productId: string;
  readonly variants: readonly ProductVariant[];
  readonly marketplaceIntegrations: readonly Integration[];
}

export function ProductOfferPicker({
  productId,
  variants,
  marketplaceIntegrations,
}: ProductOfferPickerProps) {
  const locale = useLocale();
  const t = useTranslations("products.detail");
  const tPicker = useTranslations("products.offerPicker");
  const tPair = useTranslations("marketplaceOffers.pairDialog");
  const tOffersToasts = useTranslations("marketplaceOffers.toasts");
  const tProducts = useTranslations("products");
  const toast = useToast();
  const queryClient = useQueryClient();
  const bulkPairMutation = useBulkPairMarketplaceOffersMutation();

  const [selectedVariantId, setSelectedVariantId] = useState("");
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

  const activeVariantId = selectedVariantId || (variants[0]?.id ?? "");
  const activeVariant =
    variants.find((v) => v.id === activeVariantId) ?? variants[0];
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

  const variantHasZeroStock = Boolean(
    activeVariant &&
    activeVariant.totalOnHand === 0 &&
    activeVariant.totalReserved === 0,
  );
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
    if (!activeVariantId || selectedOfferIds.length === 0) return;

    const result = await bulkPairMutation.mutateAsync({
      variantId: activeVariantId,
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
    <div id="link-offer" className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium">
          <Link2
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
          <span>{t("linkOffer")}</span>
        </div>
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

      <div className="grid gap-2 sm:grid-cols-2">
        {variants.length > 1 ? (
          <Select
            value={activeVariantId}
            onValueChange={(val) => {
              setSelectedVariantId(val ?? "");
              setSelectedOfferIds([]);
              setInitSourceOfferId("none");
            }}
          >
            <SelectTrigger
              className="w-full"
              aria-label={tProducts("form.sku")}
            >
              <SelectValue>
                {activeVariant
                  ? `${activeVariant.sku} — ${activeVariant.name}`
                  : tProducts("form.sku")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {variants.map((variant) => (
                <SelectItem key={variant.id} value={variant.id}>
                  {variant.sku} — {variant.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}

        <Select
          value={activeIntegrationId}
          onValueChange={(val) => {
            setSelectedIntegrationId(val ?? "");
            setSelectedOfferIds([]);
            setInitSourceOfferId("none");
          }}
        >
          <SelectTrigger className="w-full" aria-label={t("integration")}>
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
        />
      </div>

      <div className="max-h-60 divide-y overflow-y-auto rounded-md border">
        {offersQuery.isLoading ? (
          <p className="p-3 text-center text-xs text-muted-foreground">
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
              offer.linkedVariant?.variantId === activeVariantId;
            const isLinkedToOther = Boolean(
              offer.linkedVariant &&
              offer.linkedVariant.variantId !== activeVariantId,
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
                    <span className="font-mono">#{offer.externalOfferId}</span>
                    {offer.externalSku ? (
                      <span>SKU: {offer.externalSku}</span>
                    ) : null}
                    {offer.ean ? <span>EAN: {offer.ean}</span> : null}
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
                    <Badge variant="outline">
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
                        name: offer.linkedVariant.productName,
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
            <Badge variant="outline">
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
                <span className="shrink-0 font-mono">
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
                      ? `#${resolvedInitSourceOffer.externalOfferId} — ${resolvedInitSourceOffer.availableStock} szt. (${resolvedInitSourceOffer.name})`
                      : tPicker("initSkipOption")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {tPicker("initSkipOption")}
                  </SelectItem>
                  {selectedOffersWithStock.map((offer) => (
                    <SelectItem key={offer.id} value={offer.id}>
                      #{offer.externalOfferId} — {offer.availableStock} szt. (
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

          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={bulkPairMutation.isPending || !activeVariantId}
              onClick={() => void handleLinkOffers()}
            >
              {tPicker("linkSelectedButton", { count: selectedOffers.length })}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
