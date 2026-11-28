"use client";

import { useState } from "react";
import Link from "next/link";
import { ProductStatus, type ProductVariant } from "@openbase/contracts";
import {
  Check,
  Link2,
  Pencil,
  RefreshCw,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { formatMoney } from "@/lib/formatters";
import {
  useCreateListingMutation,
  useDeleteListingMutation,
  useProductDetail,
  useTriggerInventorySyncMutation,
  useUpdateProductMutation,
  useUpdateVariantMutation,
} from "./use-products-queries";

export interface ProductDetailSheetProps {
  readonly productId: string | null;
  readonly onClose: () => void;
}

export function ProductDetailSheet({
  productId,
  onClose,
}: ProductDetailSheetProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const toast = useToast();

  const detailQuery = useProductDetail(productId);
  const integrationsQuery = useIntegrationsListQuery();

  const updateProductMutation = useUpdateProductMutation(productId ?? "");
  const updateVariantMutation = useUpdateVariantMutation(productId ?? "");
  const createListingMutation = useCreateListingMutation(productId ?? "");
  const deleteListingMutation = useDeleteListingMutation(productId ?? "");
  const syncMutation = useTriggerInventorySyncMutation();

  const [editingProduct, setEditingProduct] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editStatus, setEditStatus] = useState<ProductStatus>(
    ProductStatus.ACTIVE,
  );

  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [variantName, setVariantName] = useState("");
  const [variantSku, setVariantSku] = useState("");
  const [variantEan, setVariantEan] = useState("");
  const [variantPriceGross, setVariantPriceGross] = useState("");

  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [integrationId, setIntegrationId] = useState<string>("");
  const [externalOfferId, setExternalOfferId] = useState<string>("");
  const [externalSku, setExternalSku] = useState<string>("");

  const product = detailQuery.data?.product;
  const listings = detailQuery.data?.listings ?? [];
  const marketplaceIntegrations = (integrationsQuery.data?.data ?? []).filter(
    (i) => i.type === "MARKETPLACE",
  );

  const activeVariantId = selectedVariantId || product?.variants[0]?.id || "";
  const selectedVariantObj = product?.variants.find(
    (v) => v.id === activeVariantId,
  );
  const selectedIntegrationObj = marketplaceIntegrations.find(
    (i) => i.id === integrationId,
  );

  const startEditProduct = () => {
    if (!product) return;
    updateProductMutation.reset();
    setEditName(product.name);
    setEditCategory(product.category ?? "");
    setEditStatus(product.status);
    setEditingProduct(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || !editName.trim()) return;
    await updateProductMutation.mutateAsync({
      name: editName.trim(),
      category: editCategory.trim() || null,
      status: editStatus,
    });
    setEditingProduct(false);
    toast.success(tProducts("toasts.updatedTitle"));
  };

  const startEditVariant = (variant: ProductVariant) => {
    updateVariantMutation.reset();
    setEditingVariantId(variant.id);
    setVariantName(variant.name);
    setVariantSku(variant.sku);
    setVariantEan(variant.ean ?? "");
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
        priceGross: parsedPrice,
      },
    });
    setEditingVariantId(null);
    toast.success(tProducts("toasts.variantUpdatedTitle"));
  };

  const handleLinkOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVariantId || !integrationId || !externalOfferId.trim()) {
      return;
    }

    await createListingMutation.mutateAsync({
      variantId: activeVariantId,
      payload: {
        integrationId,
        externalOfferId: externalOfferId.trim(),
        externalSku: externalSku.trim() || undefined,
        syncStockEnabled: true,
      },
    });

    setExternalOfferId("");
    setExternalSku("");
    toast.success(tProducts("toasts.listingLinkedTitle"));
  };

  return (
    <Sheet
      open={Boolean(productId)}
      onOpenChange={(open) => {
        if (!open) {
          setEditingProduct(false);
          setEditingVariantId(null);
          onClose();
        }
      }}
    >
      <SheetContent
        side="right"
        className="w-full overflow-y-auto overscroll-contain p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b px-6 py-4">
          <div className="flex items-start justify-between gap-3 pr-8">
            <div className="min-w-0 space-y-1">
              <SheetTitle className="truncate text-base">
                {product?.name ?? "Product"}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
                {product ? (
                  <>
                    <StatusBadge
                      label={tProducts(`status.${product.status}`)}
                      tone={mapProductStatusTone(product.status)}
                    />
                    {product.category ? <span>{product.category}</span> : null}
                  </>
                ) : (
                  ""
                )}
              </SheetDescription>
            </div>

            {product && !editingProduct ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={startEditProduct}
              >
                <Pencil aria-hidden="true" className="size-3.5" />
                <span>{t("editProduct")}</span>
              </Button>
            ) : null}
          </div>
        </SheetHeader>

        <div className="space-y-6 p-6">
          {detailQuery.isLoading ? (
            <QueryLoadingCard loadingLabel={t("variants")} />
          ) : detailQuery.isError ? (
            <QueryErrorCard
              title={t("variants")}
              error={detailQuery.error}
              onRetry={() => void detailQuery.refetch()}
            />
          ) : product ? (
            <>
              {editingProduct ? (
                <form
                  onSubmit={handleSaveProduct}
                  className="space-y-3 rounded-lg border bg-muted/20 p-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">
                      {t("editProductHeading")}
                    </h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={tCommon("cancel")}
                      onClick={() => setEditingProduct(false)}
                    >
                      <X aria-hidden="true" className="size-3.5" />
                    </Button>
                  </div>

                  {updateProductMutation.error ? (
                    <ProblemAlert
                      error={updateProductMutation.error}
                      title={t("editProductHeading")}
                    />
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <label
                        htmlFor="edit-product-name"
                        className="text-xs font-medium"
                      >
                        {tProducts("form.name")}
                      </label>
                      <Input
                        id="edit-product-name"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="edit-product-category"
                        className="text-xs font-medium"
                      >
                        {tProducts("form.category")}
                      </label>
                      <Input
                        id="edit-product-category"
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1">
                      <span className="text-xs font-medium">
                        {tProducts("columns.status")}
                      </span>
                      <Select
                        value={editStatus}
                        onValueChange={(val) => {
                          if (
                            val === ProductStatus.ACTIVE ||
                            val === ProductStatus.ARCHIVED
                          ) {
                            setEditStatus(val);
                          }
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue>
                            {tProducts(`status.${editStatus}`)}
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

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditingProduct(false)}
                    >
                      {tCommon("cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={updateProductMutation.isPending}
                    >
                      <Check aria-hidden="true" className="size-3.5" />
                      <span>
                        {updateProductMutation.isPending
                          ? t("saving")
                          : t("save")}
                      </span>
                    </Button>
                  </div>
                </form>
              ) : null}

              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{t("variants")}</h3>
                  {product.variants[0] ? (
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/inventory?sku=${encodeURIComponent(product.variants[0].sku)}`}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        <Warehouse aria-hidden="true" className="size-3.5" />
                        <span>{tProducts("actions.viewInventory")}</span>
                      </Link>
                      <Link
                        href={`/marketplace-offers?search=${encodeURIComponent(product.variants[0].sku)}`}
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        <Link2 aria-hidden="true" className="size-3.5" />
                        <span>
                          {tProducts("actions.viewMarketplaceOffers")}
                        </span>
                      </Link>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-2">
                            {product.variants.map((variant) => {
                              const isEditing = editingVariantId === variant.id;

                              if (isEditing) {
                                return (
                                  <form
                                    key={variant.id}
                                    onSubmit={(e) => handleSaveVariant(e, variant.id)}
                                    className="space-y-3 rounded-lg border bg-muted/20 p-3 text-sm"
                                  >
                                    {updateVariantMutation.error ? (
                                      <ProblemAlert
                                        error={updateVariantMutation.error}
                                        title={t("editVariantHeading")}
                                      />
                                    ) : null}

                                    <div className="grid gap-2.5 sm:grid-cols-2">
                                      <div className="space-y-1 sm:col-span-2">
                                        <label
                                          htmlFor={`var-name-${variant.id}`}
                                          className="text-xs font-medium"
                                        >
                                          {tProducts("form.variantName")}
                                        </label>
                                        <Input
                                          id={`var-name-${variant.id}`}
                                          required
                                          value={variantName}
                                          onChange={(e) => setVariantName(e.target.value)}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <label
                                          htmlFor={`var-sku-${variant.id}`}
                                          className="text-xs font-medium"
                                        >
                                          {tProducts("form.sku")}
                                        </label>
                                        <Input
                                          id={`var-sku-${variant.id}`}
                                          required
                                          value={variantSku}
                                          onChange={(e) => setVariantSku(e.target.value)}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <label
                                          htmlFor={`var-ean-${variant.id}`}
                                          className="text-xs font-medium"
                                        >
                                          {tProducts("form.ean")}
                                        </label>
                                        <Input
                                          id={`var-ean-${variant.id}`}
                                          value={variantEan}
                                          onChange={(e) => setVariantEan(e.target.value)}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <label
                                          htmlFor={`var-price-${variant.id}`}
                                          className="text-xs font-medium"
                                        >
                                          {tProducts("form.priceGross")}
                                        </label>
                                        <Input
                                          id={`var-price-${variant.id}`}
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
                        className="rounded-lg border p-3 text-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium">{variant.name}</div>
                            <div
                              translate="no"
                              className="font-mono text-xs text-muted-foreground"
                            >
                              SKU: {variant.sku}
                              {variant.ean ? ` · EAN: ${variant.ean}` : ""}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Badge variant="outline" className="tabular-nums">
                              rev {variant.aggregateRevision}
                            </Badge>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={t("editVariantButton", {
                                sku: variant.sku,
                              })}
                              onClick={() => startEditVariant(variant)}
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                            </Button>
                          </div>
                        </div>
                        <div className="mt-2 grid grid-cols-4 gap-2 text-xs text-muted-foreground">
                          <div>
                            OH:{" "}
                            <span className="font-medium text-foreground tabular-nums">
                              {variant.totalOnHand}
                            </span>
                          </div>
                          <div>
                            Res:{" "}
                            <span className="font-medium text-foreground tabular-nums">
                              {variant.totalReserved}
                            </span>
                          </div>
                          <div>
                            Sellable:{" "}
                            <span className="font-medium text-foreground tabular-nums">
                              {variant.totalSellable}
                            </span>
                          </div>
                          <div className="text-right font-medium text-foreground tabular-nums">
                            {formatMoney(
                              variant.priceGross,
                              variant.currency,
                              locale,
                            )}
                          </div>
                        </div>
                      </div>
                            );
                  })}
                          </div>
                        </section>

                        <Separator />

                        <section className="space-y-3">
                          <h3 className="text-sm font-semibold">{t("listings")}</h3>

                          {listings.length === 0 ? (
                            <p className="text-sm text-muted-foreground">
                              {t("noListings")}
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {listings.map((listing) => (
                                <div
                                  key={listing.id}
                                  className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="font-medium">
                                        {listing.integrationName ??
                                          listing.integrationProvider ??
                                          "Marketplace"}
                                      </span>
                                        <Badge variant="secondary" translate="no">
                                          {listing.externalOfferId}
                                        </Badge>
                                    </div>
                                      <div className="text-xs text-muted-foreground tabular-nums">
                                        Synced:{" "}
                                        {listing.lastSyncedStock !== null
                                          ? `${listing.lastSyncedStock} (v${listing.lastSyncedVersion})`
                                          : "Pending"}
                                        {listing.lastSyncError
                                          ? ` · Error: ${listing.lastSyncError}`
                                          : ""}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={syncMutation.isPending}
                                        onClick={() =>
                                          syncMutation.mutate({
                                            integrationId: listing.integrationId,
                                            listingIds: [listing.id],
                                          })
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
                                          deleteListingMutation.mutate({
                                            variantId: listing.variantId,
                                            listingId: listing.id,
                                          })
                                        }
                                        aria-label={t("unlink")}
                                        title={t("unlink")}
                                      >
                                        <Trash2 aria-hidden="true" className="size-3.5" />
                                      </Button>
                                    </div>
                                  </div>
                    ))}
                                </div>
                              )}

                              <form
                                onSubmit={handleLinkOffer}
                                className="space-y-3 rounded-lg border bg-muted/30 p-3"
                              >
                                <div className="flex items-center gap-1.5 text-xs font-semibold">
                                  <Link2 aria-hidden="true" className="size-3.5" />
                                  {t("linkOffer")}
                                </div>

                                {createListingMutation.error ? (
                                  <ProblemAlert
                                    error={createListingMutation.error}
                                    title={t("linkOffer")}
                                  />
                                ) : null}

                                {product.variants.length > 1 ? (
                                  <div className="space-y-1">
                                    <span className="text-xs font-medium">Variant</span>
                                    <Select
                                      value={activeVariantId}
                                      onValueChange={(val) =>
                                        val && setSelectedVariantId(val)
                                      }
                                    >
                                      <SelectTrigger className="w-full">
                                        <SelectValue>
                                          {selectedVariantObj
                                            ? `${selectedVariantObj.sku} — ${selectedVariantObj.name}`
                                            : ""}
                                        </SelectValue>
                                      </SelectTrigger>
                                      <SelectContent>
                                        {product.variants.map((v) => (
                                          <SelectItem key={v.id} value={v.id}>
                                            {v.sku} — {v.name}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>
                                ) : null}

                                <div className="space-y-1">
                                  <span className="text-xs font-medium">
                                    {t("integration")}
                                  </span>
                                  <Select
                                    value={integrationId}
                                    onValueChange={(val) => val && setIntegrationId(val)}
                                  >
                                    <SelectTrigger className="w-full">
                                      <SelectValue placeholder="Select marketplace">
                                        {selectedIntegrationObj
                                          ? `${selectedIntegrationObj.name} (${selectedIntegrationObj.provider})`
                                          : "Select marketplace"}
                                      </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                      {marketplaceIntegrations.map((int) => (
                                        <SelectItem key={int.id} value={int.id}>
                                          {int.name} ({int.provider})
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>

                                <div className="grid gap-2 sm:grid-cols-2">
                                  <div className="space-y-1">
                                    <label
                                      className="text-xs font-medium"
                                      htmlFor="listing-offer-id"
                                    >
                                      {t("offerId")}
                                    </label>
                                    <Input
                                      id="listing-offer-id"
                                      required
                                      value={externalOfferId}
                                      onChange={(e) => setExternalOfferId(e.target.value)}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <label
                                      className="text-xs font-medium"
                                      htmlFor="listing-ext-sku"
                                    >
                                      {t("externalSku")}
                                    </label>
                                    <Input
                                      id="listing-ext-sku"
                                      value={externalSku}
                                      onChange={(e) => setExternalSku(e.target.value)}
                                    />
                                  </div>
                                </div>

                                <Button
                                  type="submit"
                                  size="sm"
                                  disabled={
                                    createListingMutation.isPending ||
                                    !integrationId ||
                                    !externalOfferId.trim()
                                  }
                                >
                                  {t("linkSubmit")}
                                </Button>
                              </form>
                            </section>
            </>
          ) : null}
                      </div>
                    </SheetContent>
    </Sheet>
                );
}
