"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ProductStatus,
  ProductVariantKind,
  type ProductVariant,
} from "@openbase/contracts";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Copy,
  Layers,
  Link2,
  PackagePlus,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { isApiProblemError } from "@/lib/api/errors";
import { formatMoney } from "@/lib/formatters";
import { prefetchVariantStockTab, useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { summarizeProductExpiry } from "./expiry";
import { ExpiryBadge } from "./expiry-badge";
import { ProductCoreCard } from "./product-core-card";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
  useDeleteVariantMutation,
  useDuplicateProductMutation,
  useProductDetail,
  useUpdateVariantMutation,
} from "./use-products-queries";
import { VariantFormDialog } from "./variant-form-dialog";
import { VariantFormFields } from "./variant-form-fields";
import { VariantLotsList } from "./variant-lots-list";
import { VariantMovementsSection } from "./variant-movements-section";
import { VariantOfferPickerDialog } from "./variant-offer-picker-dialog";
import { VariantOffersList } from "./variant-offers-list";
import { VariantReservationsList } from "./variant-reservations-list";
import { VariantSetsList } from "./variant-sets-list";
import { VariantStockAdjustmentDialog } from "./variant-stock-adjustment-dialog";
import { VariantStockCounters } from "./variant-stock-counters";

type ActiveTab = "details" | "stock" | "offers" | "sets";

function parseTabParam(raw: string | null): ActiveTab {
  if (raw === "stock" || raw === "offers" || raw === "sets") return raw;
  return "details";
}

export interface ProductEditorProps {
  readonly productId: string;
}

export function ProductEditor({ productId }: ProductEditorProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const tBundles = useTranslations("bundles");
  const tExpanded = useTranslations("products.expandedRow");
  const locale = useLocale();
  const toast = useToast();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const router = useRouter();
  const queryClient = useQueryClient();
  const pathname =
    usePathname() ?? `/products/${encodeURIComponent(productId)}`;
  const searchParams = useSearchParams();

  const detailQuery = useProductDetail(productId);
  const integrationsQuery = useIntegrationsListQuery();
  const duplicateMutation = useDuplicateProductMutation();
  const deleteProductMutation = useDeleteProductMutation();
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const updateVariantMutation = useUpdateVariantMutation(productId);
  const deleteVariantMutation = useDeleteVariantMutation(productId);

  const [addVariantOpen, setAddVariantOpen] = useState(false);
  const [offerPickerOpen, setOfferPickerOpen] = useState(false);
  const [adjustStockOpen, setAdjustStockOpen] = useState(false);
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState(false);
  const [pendingDeleteVariant, setPendingDeleteVariant] =
    useState<ProductVariant | null>(null);

  const urlVariantId = searchParams.get("variantId");
  const activeTab = parseTabParam(searchParams.get("tab"));

  const product = detailQuery.data?.product;
  const standardVariants = useMemo(
    () =>
      (product?.variants ?? []).filter(
        (v) => v.kind !== ProductVariantKind.BUNDLE,
      ),
    [product?.variants],
  );
  const requestedVariant = useMemo(() => {
    if (!product || !urlVariantId) {
      return null;
    }
    return product.variants.find((v) => v.id === urlVariantId) ?? null;
  }, [product, urlVariantId]);
  const isBundleProduct = Boolean(
    product &&
    ((product.variants.length > 0 && standardVariants.length === 0) ||
      requestedVariant?.kind === ProductVariantKind.BUNDLE),
  );

  useEffect(() => {
    if (product && isBundleProduct) {
      const target =
        requestedVariant?.kind === ProductVariantKind.BUNDLE
          ? `/sets/${encodeURIComponent(product.id)}?variantId=${encodeURIComponent(requestedVariant.id)}`
          : `/sets/${encodeURIComponent(product.id)}`;
      router.replace(target);
    }
  }, [isBundleProduct, product, requestedVariant, router]);

  const listings = useMemo(
    () => detailQuery.data?.listings ?? [],
    [detailQuery.data?.listings],
  );
  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );

  const activeVariant = useMemo(() => {
    if (standardVariants.length === 0) return null;
    if (urlVariantId) {
      const matched = standardVariants.find((v) => v.id === urlVariantId);
      if (matched) return matched;
    }
    return standardVariants[0] ?? null;
  }, [standardVariants, urlVariantId]);

  const activeVariantListings = useMemo(() => {
    if (!activeVariant) return [];
    return listings.filter((l) => l.variantId === activeVariant.id);
  }, [activeVariant, listings]);

  const updateUrlState = (patch: {
    readonly variantId?: string;
    readonly tab?: ActiveTab;
  }) => {
    const next = new URLSearchParams(searchParams.toString());
    if (patch.variantId) {
      next.set("variantId", patch.variantId);
    }
    if (patch.tab) {
      next.set("tab", patch.tab);
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const stockTabHoverHandlers = useHoverIntent(
    activeTab !== "stock" && activeVariant
      ? () => prefetchVariantStockTab(queryClient, activeVariant.id)
      : undefined,
  );

  if (detailQuery.isLoading || isBundleProduct) {
    return <QueryLoadingCard loadingLabel={t("variants")} />;
  }

  if (detailQuery.isError || !product) {
    return (
      <QueryErrorCard
        title={t("variants")}
        error={detailQuery.error ?? new Error("Product not found")}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const isArchived = product.status === ProductStatus.ARCHIVED;
  const isLastVariant = product.variants.length <= 1;

  const deleteVariantDisabledReason = activeVariant
    ? isLastVariant
      ? tExpanded("cannotDeleteLastVariant")
      : activeVariant.totalReserved > 0
        ? tExpanded("cannotDeleteReservedVariant")
        : activeVariant.listingsCount > 0
          ? tExpanded("cannotDeleteLinkedVariant")
          : undefined
    : undefined;

  const handleDuplicate = () => {
    duplicateMutation.mutate(product.id, {
      onSuccess: (copy) => {
        toast.success(
          tProducts("toasts.duplicatedTitle"),
          tProducts("toasts.duplicatedDescription", { name: copy.name }),
        );
        router.push(`/products/${encodeURIComponent(copy.id)}`);
      },
      onError: (err) => {
        toast.error(
          tProducts("toasts.duplicateFailedTitle"),
          isApiProblemError(err) ? (err.detail ?? err.title) : err.message,
        );
      },
    });
  };

  const handleToggleArchive = () => {
    const nextStatus = isArchived
      ? ProductStatus.ACTIVE
      : ProductStatus.ARCHIVED;
    bulkStatusMutation.mutate(
      { productIds: [product.id], status: nextStatus },
      {
        onSuccess: () => {
          toast.success(
            nextStatus === ProductStatus.ARCHIVED
              ? tProducts("toasts.archivedSingleTitle")
              : tProducts("toasts.restoredSingleTitle"),
          );
        },
        onError: (err) => {
          toast.error(
            tProducts("toasts.statusUpdateFailedTitle"),
            isApiProblemError(err) ? (err.detail ?? err.title) : err.message,
          );
        },
      },
    );
  };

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

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={duplicateMutation.isPending}
            onClick={handleDuplicate}
          >
            <Copy aria-hidden="true" className="size-3.5" />
            <span>{tProducts("actions.duplicate")}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bulkStatusMutation.isPending}
            onClick={handleToggleArchive}
          >
            {isArchived ? (
              <ArchiveRestore aria-hidden="true" className="size-3.5" />
            ) : (
              <Archive aria-hidden="true" className="size-3.5" />
            )}
            <span>
              {isArchived
                ? tProducts("actions.restore")
                : tProducts("actions.archive")}
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              deleteProductMutation.reset();
              setPendingDeleteProduct(true);
            }}
            className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
            <span>{tProducts("actions.delete")}</span>
          </Button>
        </div>
      </div>

      <ProductCoreCard product={product} />

      {(() => {
        const productExpiry = summarizeProductExpiry(product.variants);
        if (
          productExpiry.nearExpiryQuantity <= 0 ||
          !productExpiry.nearestExpiresAt
        ) {
          return null;
        }
        return (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:border-amber-400/35 dark:bg-amber-400/10 dark:text-amber-200"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300"
              />
              <div className="min-w-0">
                <div className="font-semibold">
                  {tProducts("expiry.productAlertTitle")}
                </div>
                <p className="text-xs opacity-90">
                  {tProducts("expiry.productAlertDescription", {
                    quantity: productExpiry.nearExpiryQuantity,
                  })}
                </p>
              </div>
            </div>
            <ExpiryBadge
              expiresAt={productExpiry.nearestExpiresAt}
              quantity={productExpiry.nearExpiryQuantity}
            />
          </div>
        );
      })()}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="h-fit lg:col-span-4 xl:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-base">
              {t("variants")} ({standardVariants.length})
            </CardTitle>
            <Button
              type="button"
              size="sm"
              onClick={() => setAddVariantOpen(true)}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{tExpanded("addVariant")}</span>
            </Button>
          </CardHeader>

          <CardContent className="space-y-1.5">
            {standardVariants.map((variant) => {
              const isSelected = activeVariant?.id === variant.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => updateUrlState({ variantId: variant.id })}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border p-2.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    isSelected
                      ? "border-primary bg-primary/[0.06]"
                      : "border-transparent hover:bg-muted/50",
                  )}
                >
                  <EntityThumbnail
                    src={variant.imageUrl ?? product.imageUrl}
                    alt={variant.name}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">
                      {variant.name}
                    </div>
                    <div
                      translate="no"
                      className="truncate font-mono text-[11px] text-muted-foreground"
                    >
                      {variant.sku}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 tabular-nums">
                      <span className="font-medium text-foreground">
                        {formatMoney(
                          variant.priceGross,
                          variant.currency,
                          locale,
                        )}
                      </span>
                      <Badge
                        variant={
                          variant.totalSellable <= 0 ? "destructive" : "outline"
                        }
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {tProducts("columns.sellable")}: {variant.totalSellable}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="gap-0.5 px-1.5 py-0 text-[10px]"
                      >
                        <Link2 aria-hidden="true" className="size-2.5" />
                        <span>{variant.listingsCount}</span>
                      </Badge>
                      {(variant.usedInBundlesCount ?? 0) > 0 ? (
                        <Badge
                          variant="secondary"
                          className="gap-0.5 border-violet-500/30 bg-violet-500/10 px-1.5 py-0 text-[10px] font-medium text-violet-800 dark:text-violet-200"
                        >
                          <Layers aria-hidden="true" className="size-2.5" />
                          <span>
                            {tBundles("usedInSetsLink", {
                              count: variant.usedInBundlesCount ?? 0,
                            })}
                          </span>
                        </Badge>
                      ) : null}
                      {variant.nearestExpiresAt ? (
                        <ExpiryBadge
                          expiresAt={variant.nearestExpiresAt}
                          onlyWhenUrgent
                          className="text-[10px]"
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </CardContent>
        </Card>

        <div className="lg:col-span-8 xl:col-span-9">
          {activeVariant ? (
            <Card>
              <CardHeader className="space-y-4 border-b pb-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <EntityThumbnail
                      src={activeVariant.imageUrl ?? product.imageUrl}
                      alt={activeVariant.name}
                      size="md"
                    />
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">
                        {activeVariant.name}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <span translate="no" className="font-mono">
                          SKU: {activeVariant.sku}
                        </span>
                        {activeVariant.ean ? (
                          <span translate="no" className="font-mono">
                            · EAN: {activeVariant.ean}
                          </span>
                        ) : null}
                        <span className="font-medium text-foreground tabular-nums">
                          ·{" "}
                          {formatMoney(
                            activeVariant.priceGross,
                            activeVariant.currency,
                            locale,
                          )}
                        </span>
                        <Badge
                          variant={
                            activeVariant.totalSellable <= 0
                              ? "destructive"
                              : "outline"
                          }
                          className="px-1.5 py-0 text-[11px] tabular-nums"
                        >
                          {tProducts("columns.sellable")}:{" "}
                          {activeVariant.totalSellable}
                        </Badge>
                        {activeVariant.nearestExpiresAt ? (
                          <ExpiryBadge
                            expiresAt={activeVariant.nearestExpiresAt}
                            quantity={
                              activeVariant.nearExpiryQuantity &&
                              activeVariant.nearExpiryQuantity > 0
                                ? activeVariant.nearExpiryQuantity
                                : undefined
                            }
                          />
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(deleteVariantDisabledReason)}
                    title={deleteVariantDisabledReason}
                    onClick={() => {
                      deleteVariantMutation.reset();
                      setPendingDeleteVariant(activeVariant);
                    }}
                    className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground"
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                    <span>{tExpanded("deleteVariant")}</span>
                  </Button>
                </div>

                <div
                  role="tablist"
                  aria-label={t("workspaceTabsAria")}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "details" ? "default" : "outline"}
                    aria-selected={activeTab === "details"}
                    onClick={() => updateUrlState({ tab: "details" })}
                  >
                    {t("tabs.details")}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "stock" ? "default" : "outline"}
                    aria-selected={activeTab === "stock"}
                    onClick={() => updateUrlState({ tab: "stock" })}
                    {...stockTabHoverHandlers}
                  >
                    {t("tabs.stock")}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "offers" ? "default" : "outline"}
                    aria-selected={activeTab === "offers"}
                    onClick={() => updateUrlState({ tab: "offers" })}
                  >
                    {t("tabs.offers", {
                      count: activeVariantListings.length,
                    })}
                  </Button>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={activeTab === "sets" ? "default" : "outline"}
                    aria-selected={activeTab === "sets"}
                    onClick={() => updateUrlState({ tab: "sets" })}
                  >
                    {t("tabs.sets", {
                      count:
                        activeVariant.usedInBundles?.length ??
                        activeVariant.usedInBundlesCount ??
                        0,
                    })}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="pt-5">
                {activeTab === "details" ? (
                  <div role="tabpanel">
                    <VariantFormFields
                      key={`${activeVariant.id}:${activeVariant.updatedAt}`}
                      mode="edit"
                      productName={product.name}
                      productImageUrl={product.imageUrl}
                      variant={activeVariant}
                      isPending={updateVariantMutation.isPending}
                      error={updateVariantMutation.error}
                      idPrefix={`workspace-var-${activeVariant.id}`}
                      submitLabel={t("save")}
                      pendingLabel={t("saving")}
                      onSubmit={async (values) => {
                        await updateVariantMutation.mutateAsync({
                          variantId: activeVariant.id,
                          payload: values.updatePayload,
                        });
                        toast.success(tProducts("toasts.variantUpdatedTitle"));
                      }}
                    />
                  </div>
                ) : activeTab === "stock" ? (
                  <div role="tabpanel" className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {t("stockHeading")}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        {canWriteInventory && !isArchived ? (
                          <Button
                            size="sm"
                            variant="outline"
                            nativeButton={false}
                            render={
                              <Link
                                href={`/deliveries/new?variantIds=${encodeURIComponent(
                                  activeVariant.id,
                                )}`}
                              />
                            }
                          >
                            <PackagePlus
                              aria-hidden="true"
                              className="size-3.5"
                            />
                            <span>{t("receiveDelivery")}</span>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setAdjustStockOpen(true)}
                        >
                          <SlidersHorizontal
                            aria-hidden="true"
                            className="size-3.5"
                          />
                          <span>{t("adjustStock")}</span>
                        </Button>
                      </div>
                    </div>

                    <VariantStockCounters variant={activeVariant} />

                    <div className="border-t pt-4">
                      <VariantLotsList variantId={activeVariant.id} />
                    </div>

                    <div className="border-t pt-4">
                      <VariantReservationsList
                        variantId={activeVariant.id}
                        totalReserved={activeVariant.totalReserved}
                      />
                    </div>

                    <div className="space-y-2 border-t pt-4">
                      <h4 className="text-xs font-semibold text-muted-foreground">
                        {t("movementHistory")}
                      </h4>
                      <VariantMovementsSection
                        variantId={activeVariant.id}
                        limit={20}
                      />
                    </div>
                  </div>
                ) : activeTab === "sets" ? (
                  <div role="tabpanel">
                    <VariantSetsList variant={activeVariant} />
                  </div>
                ) : (
                  <div role="tabpanel" className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">
                          {t("listings")} ({activeVariantListings.length})
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {t("offersTargetHint", {
                            variantName: activeVariant.name,
                            sku: activeVariant.sku,
                          })}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setOfferPickerOpen(true)}
                      >
                        <Plus aria-hidden="true" className="size-3.5" />
                        <span>{tExpanded("connectOffer")}</span>
                      </Button>
                    </div>

                    <VariantOffersList
                      productId={product.id}
                      variant={activeVariant}
                      listings={activeVariantListings}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      <VariantFormDialog
        open={addVariantOpen}
        productId={product.id}
        productName={product.name}
        productImageUrl={product.imageUrl}
        onOpenChange={setAddVariantOpen}
        onSaved={(created) =>
          updateUrlState({ variantId: created.id, tab: "details" })
        }
      />

      {activeVariant ? (
        <>
          <VariantStockAdjustmentDialog
            productId={product.id}
            productName={product.name}
            variant={adjustStockOpen ? activeVariant : null}
            onClose={() => setAdjustStockOpen(false)}
          />

          <VariantOfferPickerDialog
            open={offerPickerOpen}
            productId={product.id}
            productName={product.name}
            productImageUrl={product.imageUrl}
            variant={activeVariant}
            marketplaceIntegrations={marketplaceIntegrations}
            onOpenChange={setOfferPickerOpen}
          />
        </>
      ) : null}

      <ConfirmActionDialog
        open={Boolean(pendingDeleteVariant)}
        title={tProducts("deleteVariantConfirm.title")}
        description={tProducts("deleteVariantConfirm.description", {
          name: pendingDeleteVariant?.name ?? "",
          sku: pendingDeleteVariant?.sku ?? "",
        })}
        confirmLabel={tProducts("deleteVariantConfirm.confirm")}
        pendingLabel={tProducts("deleteVariantConfirm.pending")}
        errorTitle={tProducts("deleteVariantConfirm.errorTitle")}
        isPending={deleteVariantMutation.isPending}
        error={deleteVariantMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteVariant(null);
        }}
        onConfirm={() => {
          if (!pendingDeleteVariant) return;
          const deletedId = pendingDeleteVariant.id;
          deleteVariantMutation.mutate(deletedId, {
            onSuccess: () => {
              setPendingDeleteVariant(null);
              toast.success(tProducts("toasts.variantDeletedTitle"));
              const nextVariant = product.variants.find(
                (v) => v.id !== deletedId,
              );
              if (nextVariant) {
                updateUrlState({ variantId: nextVariant.id });
              }
            },
          });
        }}
      />

      <ConfirmActionDialog
        open={pendingDeleteProduct}
        title={tProducts("deleteConfirm.title")}
        description={tProducts("deleteConfirm.description", {
          name: product.name,
        })}
        confirmLabel={tProducts("deleteConfirm.confirm")}
        pendingLabel={tProducts("deleteConfirm.pending")}
        errorTitle={tProducts("deleteConfirm.errorTitle")}
        isPending={deleteProductMutation.isPending}
        error={deleteProductMutation.error}
        onOpenChange={setPendingDeleteProduct}
        onConfirm={() => {
          deleteProductMutation.mutate(product.id, {
            onSuccess: () => {
              setPendingDeleteProduct(false);
              toast.success(tProducts("toasts.deletedTitle"));
              router.push("/products");
            },
          });
        }}
      />
    </div>
  );
}
