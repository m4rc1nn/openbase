"use client";

import { useState } from "react";
import Link from "next/link";
import {
  computeOfferSyncStatus,
  OfferSyncStatus,
  ProductStatus,
  type ProductVariant,
} from "@openbase/contracts";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ExternalLink,
  Link2,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useAdjustStockMutation,
  useInfiniteInventoryLevels,
} from "@/features/inventory/use-inventory-queries";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney, formatTimestamp } from "@/lib/formatters";
import {
  useDeleteListingMutation,
  useProductDetail,
  useTriggerInventorySyncMutation,
  useUpdateProductMutation,
  useUpdateVariantMutation,
} from "./use-products-queries";
import { ProductOfferPicker } from "./product-offer-picker";
import { ProductStockCard } from "./product-stock-card";

export interface ProductEditorProps {
  readonly productId: string;
}

export function ProductEditor({ productId }: ProductEditorProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  const detailQuery = useProductDetail(productId);
  const integrationsQuery = useIntegrationsListQuery();
  const updateProductMutation = useUpdateProductMutation(productId);
  const updateVariantMutation = useUpdateVariantMutation(productId);
  const deleteListingMutation = useDeleteListingMutation(productId);
  const syncMutation = useTriggerInventorySyncMutation();
  const adjustStockMutation = useAdjustStockMutation();

  const [pendingPullListing, setPendingPullListing] = useState<{
    readonly variantId: string;
    readonly variantSku: string;
    readonly currentOnHand: number;
    readonly currentReserved: number;
    readonly externalOfferId: string;
    readonly offerStock: number;
    readonly idempotencyKey: string;
  } | null>(null);
  const pullLevelQuery = useInfiniteInventoryLevels({
    variantId: pendingPullListing?.variantId,
    limit: 1,
  });
  const pendingPullLevel = pullLevelQuery.data?.pages[0]?.data[0];

  const product = detailQuery.data?.product;
  const listings = detailQuery.data?.listings ?? [];
  const marketplaceIntegrations = (integrationsQuery.data?.data ?? []).filter(
    (i) => i.type === "MARKETPLACE",
  );

  const [draftProduct, setDraftProduct] = useState<{
    readonly forId: string;
    readonly name: string;
    readonly category: string;
    readonly description: string;
    readonly imageUrl: string;
    readonly status: ProductStatus;
  } | null>(null);

  const activeDraft =
    draftProduct && product && draftProduct.forId === product.id
      ? draftProduct
      : product
        ? {
            forId: product.id,
            name: product.name,
            category: product.category ?? "",
            description: product.description ?? "",
            imageUrl: product.imageUrl ?? "",
            status: product.status,
          }
        : null;

  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [variantName, setVariantName] = useState("");
  const [variantSku, setVariantSku] = useState("");
  const [variantEan, setVariantEan] = useState("");
  const [variantImageUrl, setVariantImageUrl] = useState("");
  const [variantPriceGross, setVariantPriceGross] = useState("");

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDraft || !activeDraft.name.trim()) return;
    await updateProductMutation.mutateAsync({
      name: activeDraft.name.trim(),
      category: activeDraft.category.trim() || null,
      description: activeDraft.description.trim() || null,
      imageUrl: activeDraft.imageUrl.trim() || null,
      status: activeDraft.status,
    });
    toast.success(tProducts("toasts.updatedTitle"));
  };

  const startEditVariant = (variant: ProductVariant) => {
    updateVariantMutation.reset();
    setEditingVariantId(variant.id);
    setVariantName(variant.name);
    setVariantSku(variant.sku);
    setVariantEan(variant.ean ?? "");
    setVariantImageUrl(variant.imageUrl ?? "");
    setVariantPriceGross(variant.priceGross);
  };

  const handleSaveVariant = async (e: React.FormEvent, variantId: string) => {
    e.preventDefault();
    const parsedPrice = Number.parseFloat(variantPriceGross);
    if (
      !variantName.trim() ||
      !variantSku.trim() ||
      !Number.isFinite(parsedPrice)
    ) {
      return;
    }
    await updateVariantMutation.mutateAsync({
      variantId,
      payload: {
        name: variantName.trim(),
        sku: variantSku.trim(),
        ean: variantEan.trim() || null,
        imageUrl: variantImageUrl.trim() || null,
        priceGross: parsedPrice,
      },
    });
    setEditingVariantId(null);
    toast.success(tProducts("toasts.variantUpdatedTitle"));
  };

  if (detailQuery.isLoading) {
    return <QueryLoadingCard loadingLabel={t("variants")} />;
  }

  if (detailQuery.isError || !product || !activeDraft) {
    return (
      <QueryErrorCard
        title={t("variants")}
        error={detailQuery.error ?? new Error("Product not found")}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/products"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            <span>{tProducts("pageTitle")}</span>
          </Link>
          <StatusBadge
            label={tProducts(`status.${product.status}`)}
            tone={mapProductStatusTone(product.status)}
          />
        </div>

        {product.variants[0] ? (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/marketplace-offers?search=${encodeURIComponent(product.variants[0].sku)}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Link2 aria-hidden="true" className="size-3.5" />
              <span>{tProducts("actions.viewMarketplaceOffers")}</span>
            </Link>
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base">
              {t("editProductHeading")}
            </CardTitle>
            <CardDescription>{product.name}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveProduct} className="space-y-4">
              {updateProductMutation.error ? (
                <ProblemAlert
                  error={updateProductMutation.error}
                  title={t("editProductHeading")}
                />
              ) : null}

              <div className="flex items-center gap-3">
                <EntityThumbnail
                  src={activeDraft.imageUrl || product.variants[0]?.imageUrl}
                  alt={activeDraft.name || product.name}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <label
                    htmlFor="page-prod-image"
                    className="text-xs font-medium"
                  >
                    {t("imageUrl")}
                  </label>
                  <Input
                    id="page-prod-image"
                    type="url"
                    placeholder="https://..."
                    value={activeDraft.imageUrl}
                    onChange={(e) =>
                      setDraftProduct({
                        ...activeDraft,
                        imageUrl: e.target.value,
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="page-prod-name" className="text-xs font-medium">
                  {tProducts("form.name")}
                </label>
                <Input
                  id="page-prod-name"
                  required
                  value={activeDraft.name}
                  onChange={(e) =>
                    setDraftProduct({ ...activeDraft, name: e.target.value })
                  }
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <div className="space-y-1">
                  <label
                    htmlFor="page-prod-cat"
                    className="text-xs font-medium"
                  >
                    {tProducts("form.category")}
                  </label>
                  <Input
                    id="page-prod-cat"
                    value={activeDraft.category}
                    onChange={(e) =>
                      setDraftProduct({
                        ...activeDraft,
                        category: e.target.value,
                      })
                    }
                  />
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium">
                    {tProducts("columns.status")}
                  </span>
                  <Select
                    value={activeDraft.status}
                    onValueChange={(val) => {
                      if (
                        val === ProductStatus.ACTIVE ||
                        val === ProductStatus.ARCHIVED
                      ) {
                        setDraftProduct({ ...activeDraft, status: val });
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {tProducts(`status.${activeDraft.status}`)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ProductStatus.ACTIVE}>
                        {tProducts("statusActive")}
                      </SelectItem>
                      <SelectItem value={ProductStatus.ARCHIVED}>
                        {tProducts("statusArchived")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="page-prod-desc" className="text-xs font-medium">
                  {t("descriptionLabel")}
                </label>
                <Textarea
                  id="page-prod-desc"
                  rows={4}
                  value={activeDraft.description}
                  onChange={(e) =>
                    setDraftProduct({
                      ...activeDraft,
                      description: e.target.value,
                    })
                  }
                />
              </div>

              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={updateProductMutation.isPending}
              >
                <Check aria-hidden="true" className="size-3.5" />
                <span>
                  {updateProductMutation.isPending ? t("saving") : t("save")}
                </span>
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("variants")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {product.variants.map((variant) => {
                const isEditing = editingVariantId === variant.id;
                if (isEditing) {
                  return (
                    <form
                      key={variant.id}
                      onSubmit={(e) => handleSaveVariant(e, variant.id)}
                      className="space-y-3 rounded-lg border bg-muted/20 p-4 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">
                          {t("editVariantHeading")}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={tCommon("cancel")}
                          onClick={() => setEditingVariantId(null)}
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </Button>
                      </div>

                      {updateVariantMutation.error ? (
                        <ProblemAlert
                          error={updateVariantMutation.error}
                          title={t("editVariantHeading")}
                        />
                      ) : null}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1 sm:col-span-2">
                          <label
                            htmlFor={`page-var-name-${variant.id}`}
                            className="text-xs font-medium"
                          >
                            {tProducts("form.variantName")}
                          </label>
                          <Input
                            id={`page-var-name-${variant.id}`}
                            required
                            value={variantName}
                            onChange={(e) => setVariantName(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor={`page-var-sku-${variant.id}`}
                            className="text-xs font-medium"
                          >
                            {tProducts("form.sku")}
                          </label>
                          <Input
                            id={`page-var-sku-${variant.id}`}
                            required
                            value={variantSku}
                            onChange={(e) => setVariantSku(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor={`page-var-ean-${variant.id}`}
                            className="text-xs font-medium"
                          >
                            {tProducts("form.ean")}
                          </label>
                          <Input
                            id={`page-var-ean-${variant.id}`}
                            value={variantEan}
                            onChange={(e) => setVariantEan(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor={`page-var-price-${variant.id}`}
                            className="text-xs font-medium"
                          >
                            {tProducts("form.priceGross")}
                          </label>
                          <Input
                            id={`page-var-price-${variant.id}`}
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={variantPriceGross}
                            onChange={(e) =>
                              setVariantPriceGross(e.target.value)
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor={`page-var-img-${variant.id}`}
                            className="text-xs font-medium"
                          >
                            {t("imageUrl")}
                          </label>
                          <Input
                            id={`page-var-img-${variant.id}`}
                            type="url"
                            placeholder="https://..."
                            value={variantImageUrl}
                            onChange={(e) => setVariantImageUrl(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingVariantId(null)}
                        >
                          {tCommon("cancel")}
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={updateVariantMutation.isPending}
                        >
                          {updateVariantMutation.isPending
                            ? t("saving")
                            : t("save")}
                        </Button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={variant.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <EntityThumbnail
                        src={variant.imageUrl ?? product.imageUrl}
                        alt={variant.name}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-medium">
                          {variant.name}
                        </div>
                        <div
                          translate="no"
                          className="font-mono text-xs text-muted-foreground"
                        >
                          SKU: {variant.sku}
                          {variant.ean ? ` · EAN: ${variant.ean}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-4">
                      <div className="hidden text-right text-xs text-muted-foreground sm:block">
                        <div>
                          {tProducts("columns.sellable")}:{" "}
                          <span className="font-semibold text-foreground tabular-nums">
                            {variant.totalSellable}
                          </span>
                        </div>
                        <div className="font-medium text-foreground tabular-nums">
                          {formatMoney(
                            variant.priceGross,
                            variant.currency,
                            locale,
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t("editVariantButton", {
                          sku: variant.sku,
                        })}
                        onClick={() => startEditVariant(variant)}
                      >
                        <Pencil aria-hidden="true" className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <ProductStockCard product={product} />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("listings")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {listings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("noListings")}
                </p>
              ) : (
                <div className="space-y-2">
                  {listings.map((listing) => {
                    const syncStatus = computeOfferSyncStatus({
                      syncStockEnabled: listing.syncStockEnabled,
                      requestedVersion: listing.requestedVersion,
                      lastSyncedVersion: listing.lastSyncedVersion,
                      lastSyncError: listing.lastSyncError,
                    });
                    const listingVariant = product.variants.find(
                      (v) => v.id === listing.variantId,
                    );
                    const linkedVariant =
                      product.variants.length > 1 ? listingVariant : undefined;
                    const canPullOfferStock =
                      listing.offerAvailableStock !== null &&
                      listing.offerAvailableStock !== undefined &&
                      listingVariant !== undefined &&
                      listing.offerAvailableStock !==
                        listingVariant.totalOnHand;

                    return (
                      <div
                        key={listing.id}
                        className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <EntityThumbnail
                            src={listing.offerImageUrl ?? null}
                            alt={listing.offerTitle ?? listing.externalOfferId}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="truncate font-medium">
                              {listing.offerTitle ??
                                `#${listing.externalOfferId}`}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                              <span>
                                {listing.integrationName ??
                                  listing.integrationProvider ??
                                  "Marketplace"}
                              </span>
                              <Badge
                                variant="secondary"
                                className="font-mono text-[11px]"
                                translate="no"
                              >
                                #{listing.externalOfferId}
                              </Badge>
                              {listing.externalSku ? (
                                <span>SKU: {listing.externalSku}</span>
                              ) : null}
                              {listing.offerEan ? (
                                <span>EAN: {listing.offerEan}</span>
                              ) : null}
                              {linkedVariant ? (
                                <span>
                                  {linkedVariant.sku} ({linkedVariant.name})
                                </span>
                              ) : null}
                              {listing.offerPriceGross ? (
                                <span className="font-medium text-foreground tabular-nums">
                                  {formatMoney(
                                    listing.offerPriceGross,
                                    listing.offerCurrency ?? "PLN",
                                    locale,
                                  )}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                              {listing.offerPublicationStatus ? (
                                <Badge
                                  variant={
                                    listing.offerPublicationStatus === "ACTIVE"
                                      ? "secondary"
                                      : "outline"
                                  }
                                  translate="no"
                                >
                                  {listing.offerPublicationStatus}
                                </Badge>
                              ) : null}
                              <Badge
                                variant={
                                  syncStatus === OfferSyncStatus.FAILED
                                    ? "destructive"
                                    : syncStatus === OfferSyncStatus.SYNCED
                                      ? "secondary"
                                      : "outline"
                                }
                              >
                                {syncStatus === OfferSyncStatus.SYNCED
                                  ? t("syncSynced")
                                  : syncStatus === OfferSyncStatus.FAILED
                                    ? t("syncFailed")
                                    : syncStatus === OfferSyncStatus.DISABLED
                                      ? t("syncDisabled")
                                      : t("syncPending")}
                              </Badge>
                              <span>
                                {listing.lastSyncedStock !== null
                                  ? `${tProducts("columns.sellable")}: ${listing.lastSyncedStock}`
                                  : t("syncPending")}
                              </span>
                              {listing.offerAvailableStock !== null &&
                              listing.offerAvailableStock !== undefined ? (
                                <span>
                                  {"· "}
                                  {tProducts("offerPicker.channelStock", {
                                    count: listing.offerAvailableStock,
                                  })}
                                </span>
                              ) : null}
                              {listing.lastSyncedAt ? (
                                <span>
                                  {"· "}
                                  {t("lastSynced", {
                                    date: formatTimestamp(
                                      listing.lastSyncedAt,
                                      locale,
                                    ),
                                  })}
                                </span>
                              ) : null}
                            </div>
                            {listing.lastSyncError ? (
                              <p className="text-xs text-destructive">
                                {listing.lastSyncError}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {canPullOfferStock && listingVariant ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={adjustStockMutation.isPending}
                              onClick={() => {
                                adjustStockMutation.reset();
                                setPendingPullListing({
                                  variantId: listingVariant.id,
                                  variantSku: listingVariant.sku,
                                  currentOnHand: listingVariant.totalOnHand,
                                  currentReserved: listingVariant.totalReserved,
                                  externalOfferId: listing.externalOfferId,
                                  offerStock: listing.offerAvailableStock ?? 0,
                                  idempotencyKey: crypto.randomUUID(),
                                });
                              }}
                              aria-label={t("pullStockFromOffer")}
                              title={t("pullStockFromOffer")}
                            >
                              <ArrowDownToLine
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            </Button>
                          ) : null}
                          {listing.offerExternalUrl ? (
                            <a
                              href={listing.offerExternalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={buttonVariants({
                                size: "sm",
                                variant: "ghost",
                              })}
                              aria-label={t("openOnMarketplace")}
                              title={t("openOnMarketplace")}
                            >
                              <ExternalLink
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            </a>
                          ) : null}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={syncMutation.isPending}
                            onClick={() =>
                              syncMutation.mutate(
                                {
                                  integrationId: listing.integrationId,
                                  listingIds: [listing.id],
                                },
                                {
                                  onSuccess: (res) => {
                                    toast.success(
                                      tProducts(
                                        "toasts.listingSyncEnqueuedTitle",
                                      ),
                                      tProducts(
                                        "toasts.listingSyncEnqueuedDescription",
                                        { count: res.enqueuedListings },
                                      ),
                                    );
                                  },
                                  onError: (err) => {
                                    toast.error(
                                      tProducts(
                                        "toasts.listingSyncFailedTitle",
                                      ),
                                      isApiProblemError(err)
                                        ? (err.detail ?? err.title)
                                        : err.message,
                                    );
                                  },
                                },
                              )
                            }
                            aria-label={t("syncNow")}
                            title={t("syncNow")}
                          >
                            <RefreshCw
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={deleteListingMutation.isPending}
                            onClick={() =>
                              deleteListingMutation.mutate(
                                {
                                  variantId: listing.variantId,
                                  listingId: listing.id,
                                },
                                {
                                  onSuccess: () => {
                                    toast.success(
                                      tProducts("toasts.listingUnlinkedTitle"),
                                    );
                                  },
                                  onError: (err) => {
                                    toast.error(
                                      tProducts(
                                        "toasts.listingUnlinkFailedTitle",
                                      ),
                                      isApiProblemError(err)
                                        ? (err.detail ?? err.title)
                                        : err.message,
                                    );
                                  },
                                },
                              )
                            }
                            aria-label={t("unlink")}
                            title={t("unlink")}
                          >
                            <Trash2 aria-hidden="true" className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <ProductOfferPicker
                productId={product.id}
                variants={product.variants}
                marketplaceIntegrations={marketplaceIntegrations}
              />
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmActionDialog
        open={Boolean(pendingPullListing)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingPullListing(null);
          }
        }}
        title={t("pullStockTitle")}
        description={
          pendingPullListing
            ? t("pullStockDescription", {
                sku: pendingPullListing.variantSku,
                currentOnHand: pendingPullListing.currentOnHand,
                reserved: pendingPullListing.currentReserved,
                offerStock: pendingPullListing.offerStock,
                offerId: pendingPullListing.externalOfferId,
              })
            : ""
        }
        confirmLabel={
          pendingPullListing
            ? t("pullStockConfirm", {
                offerStock: pendingPullListing.offerStock,
              })
            : t("pullStockFromOffer")
        }
        pendingLabel={t("saving")}
        errorTitle={t("pullStockErrorTitle")}
        error={adjustStockMutation.error}
        isPending={adjustStockMutation.isPending || pullLevelQuery.isLoading}
        onConfirm={() => {
          if (!pendingPullListing) {
            return;
          }
          adjustStockMutation.mutate(
            {
              payload: {
                mode: "SET",
                variantId: pendingPullListing.variantId,
                quantity: pendingPullListing.offerStock,
                expectedStockVersion: pendingPullLevel?.stockVersion ?? 0,
                reason: `Wyrównanie stanu z oferty #${pendingPullListing.externalOfferId}`,
              },
              idempotencyKey: pendingPullListing.idempotencyKey,
            },
            {
              onSuccess: () => {
                toast.success(t("pullStockSuccessTitle"));
                setPendingPullListing(null);
              },
              onError: (err) => {
                toast.error(
                  t("pullStockErrorTitle"),
                  isApiProblemError(err)
                    ? (err.detail ?? err.title)
                    : err.message,
                );
              },
            },
          );
        }}
      />
    </div>
  );
}
