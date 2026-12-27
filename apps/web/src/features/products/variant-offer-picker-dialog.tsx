"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  OfferLinkFilter,
  type Integration,
  type MarketplaceOfferSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  EntityPickerDialogShell,
  EntityPickerRow,
  dedupeById,
  useDebouncedValue,
} from "@/components/openbase/entity-picker-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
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
} from "@/hooks/use-catalog-queries";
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

function resolvePublicationStatusKey(status: string) {
  switch (status.trim().toUpperCase()) {
    case "ACTIVE":
      return "publicationStatus.ACTIVE" as const;
    case "ENDED":
      return "publicationStatus.ENDED" as const;
    case "ACTIVATING":
      return "publicationStatus.ACTIVATING" as const;
    case "DRAFT":
      return "publicationStatus.DRAFT" as const;
    case "ARCHIVED":
      return "publicationStatus.ARCHIVED" as const;
    default:
      return "publicationStatus.INACTIVE" as const;
  }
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
  const tEntityPicker = useTranslations("entityPicker");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const queryClient = useQueryClient();
  const bulkPairMutation = useBulkPairMarketplaceOffersMutation();

  const [selectedIntegrationId, setSelectedIntegrationId] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [showLinked, setShowLinked] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [selectedOffersById, setSelectedOffersById] = useState<
    Readonly<Record<string, MarketplaceOfferSummary>>
  >({});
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
    search: debouncedSearch || undefined,
    limit: 20,
  });

  const offers = useMemo(
    () =>
      dedupeById(offersQuery.data?.pages.flatMap((p) => p.data) ?? []).filter(
        (offer) => offer.publicationStatus !== "ARCHIVED",
      ),
    [offersQuery.data],
  );
  const offersById = useMemo(
    () => new Map(offers.map((offer) => [offer.id, offer])),
    [offers],
  );
  const summary = offersQuery.data?.pages[0]?.summary;

  const resolvedSelectedOffers = useMemo(
    () =>
      Object.values(selectedOffersById).map(
        (stored) => offersById.get(stored.id) ?? stored,
      ),
    [selectedOffersById, offersById],
  );

  const isOfferEligible = (offer: MarketplaceOfferSummary): boolean =>
    !offer.linkedVariant &&
    offer.publicationStatus !== "ARCHIVED" &&
    (showInactive || offer.publicationStatus === "ACTIVE");

  const eligibleSelectedOffers = useMemo(
    () => resolvedSelectedOffers.filter(isOfferEligible),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvedSelectedOffers, showInactive],
  );
  const ineligibleSelectedCount =
    resolvedSelectedOffers.length - eligibleSelectedOffers.length;

  const selectedOffersWithStock = useMemo(
    () =>
      eligibleSelectedOffers.filter(
        (offer) =>
          offer.availableStock > 0 && offer.publicationStatus === "ACTIVE",
      ),
    [eligibleSelectedOffers],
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
    const exists = Boolean(selectedOffersById[offer.id]);
    if (!exists && offer.linkedVariant) {
      return;
    }

    const nextMap = exists
      ? Object.fromEntries(
          Object.entries(selectedOffersById).filter(([id]) => id !== offer.id),
        )
      : { ...selectedOffersById, [offer.id]: offer };
    setSelectedOffersById(nextMap);
    setIdempotencyKey(crypto.randomUUID());

    const nextEligible = Object.values(nextMap)
      .map((stored) => offersById.get(stored.id) ?? stored)
      .filter(isOfferEligible);

    if (
      !exists &&
      offer.availableStock > 0 &&
      offer.publicationStatus === "ACTIVE" &&
      variantHasZeroStock
    ) {
      if (nextEligible.length === 1) {
        setInitSourceOfferId(offer.id);
      }
    } else if (exists && initSourceOfferId === offer.id) {
      const remainingWithStock = nextEligible.filter(
        (o) => o.availableStock > 0 && o.publicationStatus === "ACTIVE",
      );
      setInitSourceOfferId(
        remainingWithStock.length === 1 && variantHasZeroStock
          ? (remainingWithStock[0]?.id ?? "none")
          : "none",
      );
    }
  };

  const handleClearSelection = () => {
    setSelectedOffersById({});
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
  };

  const handleLinkOffers = async () => {
    if (eligibleSelectedOffers.length === 0) return;

    const result = await bulkPairMutation.mutateAsync({
      variantId: variant.id,
      offerIds: eligibleSelectedOffers.map((offer) => offer.id),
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

    setSelectedOffersById({});
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
  };

  const formatPublicationStatus = (status: string): string =>
    tPicker(resolvePublicationStatusKey(status));

  const displayVariantTitle =
    variant.name && variant.name !== productName
      ? `${productName} · ${variant.name}`
      : productName;

  const contextStrip = (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2.5">
        <EntityThumbnail
          src={variant.imageUrl ?? productImageUrl}
          alt={variant.name}
          size="sm"
        />
        <div className="min-w-0">
          <div
            className="truncate font-medium text-foreground"
            title={displayVariantTitle}
          >
            {displayVariantTitle}
          </div>
          <div
            translate="no"
            className="truncate font-mono text-[11px] text-muted-foreground"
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
  );

  const filters = (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <Select
        value={activeIntegrationId}
        onValueChange={(val) => {
          setSelectedIntegrationId(val ?? "");
        }}
      >
        <SelectTrigger className="w-full sm:w-64" aria-label={t("integration")}>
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
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <Checkbox
            checked={showInactive}
            onCheckedChange={(checked) => {
              setShowInactive(Boolean(checked));
            }}
          />
          <span>{tPicker("showInactive")}</span>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <Checkbox
            checked={showLinked}
            onCheckedChange={(checked) => {
              setShowLinked(Boolean(checked));
            }}
          />
          <span>{tPicker("showLinked")}</span>
        </label>
      </div>
    </div>
  );

  const emptyState =
    summary && summary.total === 0 && !debouncedSearch ? (
      <div className="space-y-2">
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
      </div>
    ) : summary && summary.total > 0 && !showLinked && !debouncedSearch ? (
      <div className="space-y-2">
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
      </div>
    ) : (
      <p>{tPicker("noMatchesTitle")}</p>
    );

  const selectionOptionsSlot =
    resolvedSelectedOffers.length > 0 ? (
      <div className="space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-foreground">
              {tPicker("summaryTitle")}
            </span>
            <Badge variant="outline" className="tabular-nums">
              {tPicker("selectedCount", {
                count: resolvedSelectedOffers.length,
              })}
            </Badge>
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={handleClearSelection}
          >
            {tEntityPicker("clearSelection")}
          </Button>
        </div>

        {ineligibleSelectedCount > 0 ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-foreground">
            {tPicker("ineligibleSelectedNotice", {
              count: ineligibleSelectedCount,
            })}
          </p>
        ) : null}

        <label className="flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={syncStockEnabled}
            onCheckedChange={(checked) => setSyncStockEnabled(Boolean(checked))}
          />
          <span>{tPair("syncStock")}</span>
        </label>

        {canInitializeStock ? (
          <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
            <div className="font-medium text-foreground">
              {tPicker("initSourceLabel")}
            </div>
            <Select
              value={resolvedInitSourceOffer?.id ?? "none"}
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
          <ProblemAlert error={bulkPairMutation.error} title={t("linkOffer")} />
        ) : null}
      </div>
    ) : null;

  return (
    <EntityPickerDialogShell
      title={
        <>
          <Link2 aria-hidden="true" className="size-4 text-muted-foreground" />
          <span>{tPicker("dialogTitle")}</span>
        </>
      }
      description={tPicker("dialogDescription")}
      contextStrip={contextStrip}
      filters={filters}
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder={tPicker("searchPlaceholder")}
      clearSearchLabel={tEntityPicker("clearSearch")}
      resetScrollKey={`${activeIntegrationId}|${showInactive}|${showLinked}|${debouncedSearch}`}
      itemCount={offers.length}
      isInitialLoading={offersQuery.isLoading}
      isInitialError={offersQuery.isError}
      initialError={offersQuery.error}
      onRetryInitial={() => void offersQuery.refetch()}
      hasNextPage={Boolean(offersQuery.hasNextPage)}
      isFetchingNextPage={offersQuery.isFetchingNextPage}
      isFetchNextPageError={offersQuery.isFetchNextPageError}
      onLoadMore={() => void offersQuery.fetchNextPage()}
      loadingLabel={tEntityPicker("loading")}
      loadingMoreLabel={tEntityPicker("loadingMore")}
      loadMoreLabel={tPicker("loadMore")}
      retryLabel={tEntityPicker("retry")}
      endOfResultsLabel={tEntityPicker("endOfResults", {
        count: offers.length,
      })}
      nextPageErrorLabel={tEntityPicker("nextPageError")}
      errorTitle={tPicker("dialogTitle")}
      emptyState={emptyState}
      selectionOptionsSlot={selectionOptionsSlot}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            disabled={
              bulkPairMutation.isPending || eligibleSelectedOffers.length === 0
            }
            onClick={() => void handleLinkOffers()}
          >
            {tPicker("linkSelectedButton", {
              count: eligibleSelectedOffers.length,
            })}
          </Button>
        </>
      }
    >
      {offers.map((offer) => {
        const isSelected = Boolean(selectedOffersById[offer.id]);
        const isLinkedToThisVariant =
          offer.linkedVariant?.variantId === variant.id;
        const isLinkedToOther = Boolean(
          offer.linkedVariant && offer.linkedVariant.variantId !== variant.id,
        );
        const isDisabled = isLinkedToThisVariant || isLinkedToOther;

        const linkedLabel =
          isLinkedToOther && offer.linkedVariant
            ? tPicker("linkedTo", {
                name: `${offer.linkedVariant.productName} (${offer.linkedVariant.sku})`,
              })
            : undefined;

        return (
          <EntityPickerRow
            key={offer.id}
            as="label"
            selected={isSelected}
            disabled={isDisabled}
            leadingControl={
              <Checkbox
                checked={isLinkedToThisVariant ? true : isSelected}
                disabled={isDisabled && !isSelected}
                onCheckedChange={() => toggleOfferSelection(offer)}
                aria-label={offer.name}
              />
            }
            thumbnail={
              <EntityThumbnail
                src={offer.imageUrl}
                alt={offer.name}
                size="sm"
              />
            }
            title={offer.name}
            meta={
              <>
                <span translate="no" className="font-mono">
                  #{offer.externalOfferId}
                </span>
                {offer.externalSku ? (
                  <span translate="no" className="truncate">
                    SKU: {offer.externalSku}
                  </span>
                ) : null}
                {offer.ean ? (
                  <span translate="no" className="truncate">
                    EAN: {offer.ean}
                  </span>
                ) : null}
              </>
            }
            note={
              isLinkedToThisVariant ? (
                <>
                  <Link2 aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate font-medium text-foreground">
                    {tPicker("alreadyLinkedThisVariant")}
                  </span>
                </>
              ) : linkedLabel ? (
                <>
                  <Link2 aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate">{linkedLabel}</span>
                </>
              ) : undefined
            }
            noteTooltip={linkedLabel}
            trailingPrimary={
              offer.priceGross ? (
                <span className="text-sm font-medium text-foreground">
                  {formatMoney(offer.priceGross, offer.currency, locale)}
                </span>
              ) : undefined
            }
            trailingSecondary={
              <span className="text-[11px] text-muted-foreground">
                {tPicker("channelStockShort", { count: offer.availableStock })}
              </span>
            }
            trailingBadge={
              offer.publicationStatus !== "ACTIVE" ? (
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  {formatPublicationStatus(offer.publicationStatus)}
                </Badge>
              ) : undefined
            }
          />
        );
      })}
    </EntityPickerDialogShell>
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
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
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
