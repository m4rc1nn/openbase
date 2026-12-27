"use client";

import { useMemo, useState } from "react";
import { Check, Layers, Link2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  ProductStatus,
  ProductVariantKind,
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
import { BundleBadge } from "@/features/bundles/bundle-stock-badge";
import { CreateSetDialog } from "@/features/bundles/create-set-dialog";
import { useInfiniteProducts } from "@/hooks/use-catalog-queries";
import { formatMoney } from "@/lib/formatters";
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

interface PickerVariant extends ProductVariant {
  readonly productName: string;
  readonly productImageUrl: string | null;
}

interface PairOfferBodyProps {
  readonly targetOffers: readonly MarketplaceOfferSummary[];
  readonly onClose: () => void;
  readonly onCompleted?: () => void;
  readonly onOpenCreateSet?: (offer: MarketplaceOfferSummary) => void;
}

function PairOfferBody({
  targetOffers,
  onClose,
  onCompleted,
  onOpenCreateSet,
}: PairOfferBodyProps) {
  const locale = useLocale();
  const t = useTranslations("marketplaceOffers.pairDialog");
  const tBundles = useTranslations("bundles");
  const tOffers = useTranslations("marketplaceOffers");
  const tEntityPicker = useTranslations("entityPicker");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const pairMutation = usePairMarketplaceOfferMutation();
  const bulkPairMutation = useBulkPairMarketplaceOffersMutation();

  const isBulk = targetOffers.length > 1;
  const singleOffer =
    targetOffers.length === 1 ? (targetOffers[0] ?? null) : null;

  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"ALL" | ProductVariantKind>(
    "ALL",
  );
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [selectedVariant, setSelectedVariant] = useState<PickerVariant | null>(
    null,
  );
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);
  const [initializeLocalStock, setInitializeLocalStock] = useState(false);
  const [initSourceOfferId, setInitSourceOfferId] = useState<string>("none");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const productsQuery = useInfiniteProducts({
    status: ProductStatus.ACTIVE,
    kind: kindFilter === "ALL" ? undefined : kindFilter,
    search: debouncedSearch || undefined,
    limit: 20,
  });

  const variants = useMemo(
    () =>
      dedupeById(
        (productsQuery.data?.pages.flatMap((p) => p.data) ?? []).flatMap((p) =>
          p.variants
            .filter((v) =>
              kindFilter === "ALL"
                ? true
                : (v.kind ?? ProductVariantKind.STANDARD) === kindFilter,
            )
            .map((v) => ({
              ...v,
              productName: p.name,
              productImageUrl: v.imageUrl ?? p.imageUrl ?? null,
            })),
        ),
      ),
    [kindFilter, productsQuery.data],
  );

  const resolvedSelectedVariant = useMemo(() => {
    if (!selectedVariant) return null;
    return variants.find((v) => v.id === selectedVariant.id) ?? selectedVariant;
  }, [selectedVariant, variants]);

  const isSelectedAlreadyLinkedToSingleOffer = Boolean(
    singleOffer &&
    resolvedSelectedVariant &&
    singleOffer.linkedVariant?.variantId === resolvedSelectedVariant.id,
  );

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

  const isSelectedBundle =
    resolvedSelectedVariant?.kind === ProductVariantKind.BUNDLE;
  const variantHasZeroStock = Boolean(
    resolvedSelectedVariant &&
    !isSelectedBundle &&
    resolvedSelectedVariant.totalOnHand === 0 &&
    resolvedSelectedVariant.totalReserved === 0,
  );
  const canInitializeStock = Boolean(
    !isSelectedBundle &&
    variantHasZeroStock &&
    offersWithStock.length > 0 &&
    !isSelectedAlreadyLinkedToSingleOffer,
  );

  const resolvedInitSourceOffer =
    canInitializeStock && initSourceOfferId !== "none"
      ? offersWithStock.find((o) => o.id === initSourceOfferId)
      : undefined;

  const handleSelectVariant = (variant: PickerVariant) => {
    setSelectedVariant(variant);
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

  const handleClearSelection = () => {
    setSelectedVariant(null);
    setInitializeLocalStock(false);
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
  };

  const handlePair = async () => {
    if (
      targetOffers.length === 0 ||
      !resolvedSelectedVariant ||
      isSelectedAlreadyLinkedToSingleOffer
    ) {
      return;
    }

    if (singleOffer) {
      await pairMutation.mutateAsync({
        offerId: singleOffer.id,
        payload: {
          variantId: resolvedSelectedVariant.id,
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
        variantId: resolvedSelectedVariant.id,
        offerIds: targetOffers.map((item) => item.id),
        syncStockEnabled,
        initializeLocalStockFromOfferId: resolvedInitSourceOffer?.id,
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

    setSelectedVariant(null);
    setInitializeLocalStock(false);
    setInitSourceOfferId("none");
    setIdempotencyKey(crypto.randomUUID());
    onCompleted?.();
    onClose();
  };

  const activeError = pairMutation.error ?? bulkPairMutation.error;
  const isSubmitting = pairMutation.isPending || bulkPairMutation.isPending;

  const contextStrip = singleOffer ? (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2.5">
        <EntityThumbnail
          src={singleOffer.imageUrl}
          alt={singleOffer.name}
          size="sm"
        />
        <div className="min-w-0">
          <div
            className="truncate font-medium text-foreground"
            title={singleOffer.name}
          >
            {singleOffer.name}
          </div>
          <div
            translate="no"
            className="truncate font-mono text-[11px] text-muted-foreground"
          >
            #{singleOffer.externalOfferId}
            {singleOffer.externalSku
              ? ` · SKU: ${singleOffer.externalSku}`
              : ""}
            {singleOffer.ean ? ` · EAN: ${singleOffer.ean}` : ""}
          </div>
        </div>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        {singleOffer.priceGross ? (
          <div className="font-medium text-foreground">
            {formatMoney(singleOffer.priceGross, singleOffer.currency, locale)}
          </div>
        ) : null}
        <div className="text-[11px] text-muted-foreground">
          {t("availableStock", { count: singleOffer.availableStock })}
        </div>
      </div>
    </div>
  ) : isBulk ? (
    <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      {t("bulkSummary", {
        unlinked: unlinkedTargetOffers.length,
        linked: targetOffers.length - unlinkedTargetOffers.length,
      })}
    </div>
  ) : null;

  const selectionOptionsSlot = (
    <div className="space-y-2.5 text-xs">
      {resolvedSelectedVariant ? (
        <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2">
          <div className="min-w-0">
            <div className="text-[11px] text-muted-foreground">
              {t("selectedVariantLabel")}
            </div>
            <div className="truncate font-medium text-foreground">
              {resolvedSelectedVariant.productName}
              {resolvedSelectedVariant.name &&
              resolvedSelectedVariant.name !==
                resolvedSelectedVariant.productName
                ? ` · ${resolvedSelectedVariant.name}`
                : ""}
            </div>
            <div
              translate="no"
              className="truncate font-mono text-[11px] text-muted-foreground"
            >
              {resolvedSelectedVariant.sku}
            </div>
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
      ) : null}

      {isSelectedAlreadyLinkedToSingleOffer ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-foreground">
          {t("alreadyLinkedNotice")}
        </p>
      ) : null}

      <label className="flex cursor-pointer items-center gap-2">
        <Checkbox
          checked={syncStockEnabled}
          onCheckedChange={(checked) => setSyncStockEnabled(Boolean(checked))}
        />
        <span>{t("syncStock")}</span>
      </label>

      {canInitializeStock && singleOffer ? (
        <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
          <label className="flex cursor-pointer items-center gap-2 font-medium">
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
        <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
          <div className="font-medium text-foreground">
            {t("initSourceLabel")}
          </div>
          <Select
            value={resolvedInitSourceOffer?.id ?? "none"}
            onValueChange={(val) => {
              setInitSourceOfferId(val ?? "none");
              setIdempotencyKey(crypto.randomUUID());
            }}
          >
            <SelectTrigger className="w-full bg-background">
              <SelectValue>
                {resolvedInitSourceOffer
                  ? `#${resolvedInitSourceOffer.externalOfferId} — ${t("piecesShort", { count: resolvedInitSourceOffer.availableStock })} (${resolvedInitSourceOffer.name})`
                  : t("initSkipOption")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("initSkipOption")}</SelectItem>
              {offersWithStock.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  #{item.externalOfferId} —{" "}
                  {t("piecesShort", { count: item.availableStock })} (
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

      {activeError ? (
        <ProblemAlert error={activeError} title={t("title")} />
      ) : null}
    </div>
  );

  return (
    <EntityPickerDialogShell
      title={
        <>
          <Link2 aria-hidden="true" className="size-4 text-muted-foreground" />
          <span>
            {isBulk
              ? t("bulkTitle", { count: targetOffers.length })
              : t("title")}
          </span>
        </>
      }
      description={t("description")}
      contextStrip={
        <div className="space-y-2">
          {contextStrip}
          <div
            role="group"
            aria-label={tBundles("pageTitle")}
            className="flex flex-wrap rounded-md border border-border bg-muted/40 p-0.5"
          >
            {(
              [
                { value: "ALL", label: tBundles("pairFilterAll") },
                {
                  value: ProductVariantKind.STANDARD,
                  label: tBundles("pairFilterProducts"),
                },
                {
                  value: ProductVariantKind.BUNDLE,
                  label: tBundles("pairFilterSets"),
                },
              ] as const
            ).map((option) => (
              <Button
                key={option.value}
                type="button"
                size="xs"
                variant={kindFilter === option.value ? "secondary" : "ghost"}
                aria-pressed={kindFilter === option.value}
                onClick={() => setKindFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      }
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder={t("searchPlaceholder")}
      clearSearchLabel={tEntityPicker("clearSearch")}
      resetScrollKey={`${kindFilter}:${debouncedSearch}`}
      itemCount={variants.length}
      isInitialLoading={productsQuery.isLoading}
      isInitialError={productsQuery.isError}
      initialError={productsQuery.error}
      onRetryInitial={() => void productsQuery.refetch()}
      hasNextPage={Boolean(productsQuery.hasNextPage)}
      isFetchingNextPage={productsQuery.isFetchingNextPage}
      isFetchNextPageError={productsQuery.isFetchNextPageError}
      onLoadMore={() => void productsQuery.fetchNextPage()}
      loadingLabel={tEntityPicker("loading")}
      loadingMoreLabel={tEntityPicker("loadingMore")}
      loadMoreLabel={t("loadMoreVariants")}
      retryLabel={tEntityPicker("retry")}
      endOfResultsLabel={tEntityPicker("endOfResults", {
        count: variants.length,
      })}
      nextPageErrorLabel={tEntityPicker("nextPageError")}
      errorTitle={t("title")}
      emptyState={
        <p>{debouncedSearch ? t("noMatchesTitle") : t("emptyTitle")}</p>
      }
      selectionOptionsSlot={selectionOptionsSlot}
      footer={
        <>
          {singleOffer && !singleOffer.linkedVariant && onOpenCreateSet ? (
            <Button
              type="button"
              variant="secondary"
              className="gap-1.5 sm:mr-auto"
              onClick={() => onOpenCreateSet(singleOffer)}
            >
              <Layers aria-hidden="true" className="size-3.5" />
              <span>{tBundles("createFromOfferButton")}</span>
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            disabled={
              !resolvedSelectedVariant ||
              isSelectedAlreadyLinkedToSingleOffer ||
              isSubmitting
            }
            onClick={() => void handlePair()}
          >
            {isSubmitting
              ? t("pairing")
              : isBulk
                ? t("confirmBulk", { count: targetOffers.length })
                : t("pairSubmit")}
          </Button>
        </>
      }
    >
      {variants.map((v) => {
        const isSelected = resolvedSelectedVariant?.id === v.id;
        const isAlreadyLinkedToSingleOffer = Boolean(
          singleOffer?.linkedVariant?.variantId === v.id,
        );
        const fullTitle =
          v.name && v.name !== v.productName
            ? `${v.productName} · ${v.name}`
            : v.productName;

        return (
          <EntityPickerRow
            key={v.id}
            as="button"
            selected={isSelected}
            disabled={isAlreadyLinkedToSingleOffer}
            onClick={() => handleSelectVariant(v)}
            leadingControl={
              <span
                aria-hidden="true"
                className={`flex size-4 items-center justify-center rounded-full border transition-colors ${
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/50 bg-transparent dark:bg-input/30"
                }`}
              >
                {isSelected ? <Check className="size-2.5" /> : null}
              </span>
            }
            thumbnail={
              <EntityThumbnail
                src={v.productImageUrl}
                alt={fullTitle}
                size="sm"
              />
            }
            title={fullTitle}
            meta={
              <>
                {v.kind === ProductVariantKind.BUNDLE ? (
                  <BundleBadge className="mr-1 py-0 text-[10px]" />
                ) : null}
                <span translate="no" className="truncate font-mono">
                  {v.sku}
                </span>
                {v.ean ? (
                  <span translate="no" className="truncate font-mono">
                    EAN: {v.ean}
                  </span>
                ) : null}
              </>
            }
            trailingPrimary={
              <span className="text-xs font-medium text-foreground">
                {t("availableStock", { count: v.totalSellable })}
              </span>
            }
            trailingBadge={
              isAlreadyLinkedToSingleOffer ? (
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                  {t("alreadyLinkedBadge")}
                </Badge>
              ) : v.listingsCount > 0 ? (
                <span className="text-[11px] text-muted-foreground">
                  {t("linkedCount", { count: v.listingsCount })}
                </span>
              ) : undefined
            }
          />
        );
      })}
    </EntityPickerDialogShell>
  );
}

export function PairOfferDialog({
  offer,
  offers = [],
  onClose,
  onCompleted,
}: PairOfferDialogProps) {
  const [setFromOffer, setSetFromOffer] =
    useState<MarketplaceOfferSummary | null>(null);
  const targetOffers = useMemo(
    () => (offers.length > 0 ? offers : offer ? [offer] : []),
    [offer, offers],
  );
  const targetKey = targetOffers.map((item) => item.id).join(",");

  return (
    <>
      <Dialog
        open={targetOffers.length > 0 && !setFromOffer}
        onOpenChange={(open) => !open && onClose()}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          {targetOffers.length > 0 && !setFromOffer ? (
            <PairOfferBody
              key={targetKey}
              targetOffers={targetOffers}
              onClose={onClose}
              onCompleted={onCompleted}
              onOpenCreateSet={(target) => setSetFromOffer(target)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <CreateSetDialog
        open={Boolean(setFromOffer)}
        offer={setFromOffer}
        onOpenChange={(open) => {
          if (!open) {
            setSetFromOffer(null);
          }
        }}
        onCreated={() => {
          setSetFromOffer(null);
          onCompleted?.();
          onClose();
        }}
      />
    </>
  );
}
