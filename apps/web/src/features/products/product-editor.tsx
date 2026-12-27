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
  Archive,
  ArchiveRestore,
  Copy,
  Layers,
  Link2,
  MoreHorizontal,
  PackagePlus,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { PageHeader } from "@/components/openbase/page-header";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { useHumanError } from "@/lib/api/use-human-error";
import { formatMoney } from "@/lib/formatters";
import { prefetchVariantStockTab } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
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
  const { presentError } = useHumanError();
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
  const [duplicateSource, setDuplicateSource] = useState<ProductVariant | null>(
    null,
  );
  const [offerPickerOpen, setOfferPickerOpen] = useState(false);
  const [adjustStockOpen, setAdjustStockOpen] = useState(false);
  const [pendingArchiveProduct, setPendingArchiveProduct] = useState(false);
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState(false);
  const [pendingDeleteVariant, setPendingDeleteVariant] =
    useState<ProductVariant | null>(null);
  const [variantFilter, setVariantFilter] = useState("");
  const [variantFormDirty, setVariantFormDirty] = useState(false);

  const urlVariantId = searchParams.get("variantId");
  const activeTab = parseTabParam(searchParams.get("tab"));

  useEffect(() => {
    if (!variantFormDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [variantFormDirty]);

  const product = detailQuery.data?.product;
  const standardVariants = useMemo(
    () =>
      (product?.variants ?? []).filter(
        (v) => v.kind !== ProductVariantKind.BUNDLE,
      ),
    [product?.variants],
  );
  const filteredSidebarVariants = useMemo(() => {
    const query = variantFilter.trim().toLowerCase();
    if (!query) return standardVariants;
    return standardVariants.filter(
      (v) =>
        v.name.toLowerCase().includes(query) ||
        v.sku.toLowerCase().includes(query) ||
        (v.ean?.toLowerCase().includes(query) ?? false),
    );
  }, [standardVariants, variantFilter]);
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
    const isSwitchingAway =
      (patch.variantId && patch.variantId !== activeVariant?.id) ||
      (patch.tab && patch.tab !== activeTab);
    if (
      isSwitchingAway &&
      activeTab === "details" &&
      variantFormDirty &&
      !window.confirm(t("unsavedVariantConfirm"))
    ) {
      return;
    }
    if (patch.variantId && patch.variantId !== activeVariant?.id) {
      setVariantFormDirty(false);
    }
    const next = new URLSearchParams(searchParams.toString());
    if (patch.variantId) {
      next.set("variantId", patch.variantId);
    }
    if (patch.tab) {
      next.set("tab", patch.tab);
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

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
          presentError(err, { operationKind: "write" }).description,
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
          setPendingArchiveProduct(false);
          toast.success(
            nextStatus === ProductStatus.ARCHIVED
              ? tProducts("toasts.archivedSingleTitle")
              : tProducts("toasts.restoredSingleTitle"),
          );
        },
        onError: (err) => {
          toast.error(
            tProducts("toasts.statusUpdateFailedTitle"),
            presentError(err, { operationKind: "write" }).description,
          );
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={product.name}
        backHref="/products"
        backLabel={tProducts("pageTitle")}
        actions={
          <>
            <StatusBadge
              label={tProducts(`status.${product.status}`)}
              tone={mapProductStatusTone(product.status)}
            />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={t("productActionsAria")}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  disabled={duplicateMutation.isPending}
                  onClick={handleDuplicate}
                >
                  <Copy aria-hidden="true" className="size-4" />
                  <span>{tProducts("actions.duplicate")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={bulkStatusMutation.isPending}
                  onClick={() => {
                    bulkStatusMutation.reset();
                    setPendingArchiveProduct(true);
                  }}
                >
                  {isArchived ? (
                    <ArchiveRestore aria-hidden="true" className="size-4" />
                  ) : (
                    <Archive aria-hidden="true" className="size-4" />
                  )}
                  <span>
                    {isArchived
                      ? tProducts("actions.restore")
                      : tProducts("actions.archive")}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    deleteProductMutation.reset();
                    setPendingDeleteProduct(true);
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span>{tProducts("actions.delete")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <ProductCoreCard product={product} />

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="flex h-fit min-w-0 flex-col lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:col-span-4 xl:col-span-3">
          <CardHeader className="flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 pb-3">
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

          {standardVariants.length > 6 ? (
            <div className="shrink-0 px-4 pb-2">
              <Input
                type="search"
                value={variantFilter}
                onChange={(e) => setVariantFilter(e.target.value)}
                placeholder={t("filterVariantsPlaceholder")}
                aria-label={t("filterVariantsPlaceholder")}
                className="h-8 text-xs"
              />
            </div>
          ) : null}

          <CardContent className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
            {filteredSidebarVariants.map((variant) => {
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

        <div className="min-w-0 lg:col-span-8 xl:col-span-9">
          {activeVariant ? (
            <Card>
              <CardHeader className="space-y-4 border-b pb-4">
                <div className="flex min-w-0 flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="flex w-full min-w-0 flex-1 items-center gap-3 sm:w-auto">
                    <EntityThumbnail
                      src={activeVariant.imageUrl ?? product.imageUrl}
                      alt={activeVariant.name}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <CardTitle className="break-words text-base">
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

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("variantActionsAria")}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden="true" className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44">
                      {canWriteInventory ? (
                        <>
                          <DropdownMenuItem
                            onClick={() => {
                              setDuplicateSource(activeVariant);
                              setAddVariantOpen(true);
                            }}
                          >
                            <Copy aria-hidden="true" className="size-4" />
                            <span>{tExpanded("duplicateVariant")}</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      ) : null}
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={Boolean(deleteVariantDisabledReason)}
                        onClick={() => {
                          deleteVariantMutation.reset();
                          setPendingDeleteVariant(activeVariant);
                        }}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                        <span>{tExpanded("deleteVariant")}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <UnderlineTabBar
                  ariaLabel={t("workspaceTabsAria")}
                  items={[
                    {
                      id: "details",
                      label: t("tabs.details"),
                      active: activeTab === "details",
                      onSelect: () => updateUrlState({ tab: "details" }),
                    },
                    {
                      id: "stock",
                      label: t("tabs.stock"),
                      active: activeTab === "stock",
                      onSelect: () => updateUrlState({ tab: "stock" }),
                      onPrefetch: activeVariant
                        ? () =>
                            prefetchVariantStockTab(
                              queryClient,
                              activeVariant.id,
                            )
                        : undefined,
                    },
                    {
                      id: "offers",
                      label: t("tabs.offers", {
                        count: activeVariantListings.length,
                      }),
                      active: activeTab === "offers",
                      onSelect: () => updateUrlState({ tab: "offers" }),
                    },
                    {
                      id: "sets",
                      label: t("tabs.sets", {
                        count:
                          activeVariant.usedInBundles?.length ??
                          activeVariant.usedInBundlesCount ??
                          0,
                      }),
                      active: activeTab === "sets",
                      onSelect: () => updateUrlState({ tab: "sets" }),
                    },
                  ]}
                />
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
                      onDirtyChange={setVariantFormDirty}
                      onSubmit={async (values) => {
                        await updateVariantMutation.mutateAsync({
                          variantId: activeVariant.id,
                          payload: values.updatePayload,
                        });
                        setVariantFormDirty(false);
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
                      <VariantLotsList
                        variantId={activeVariant.id}
                        variantSku={activeVariant.sku}
                        plannedIncomingQuantity={
                          activeVariant.plannedIncomingQuantity
                        }
                      />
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
        duplicateSource={duplicateSource}
        existingSkus={product.variants.map((v) => v.sku)}
        onOpenChange={(nextOpen) => {
          setAddVariantOpen(nextOpen);
          if (!nextOpen) {
            setDuplicateSource(null);
          }
        }}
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
        open={pendingArchiveProduct}
        tone="default"
        title={
          isArchived
            ? tProducts("bulkConfirm.restoreTitle", { count: 1 })
            : tProducts("bulkConfirm.archiveTitle", { count: 1 })
        }
        description={
          isArchived
            ? tProducts("bulkConfirm.restoreDescription", { count: 1 })
            : tProducts("bulkConfirm.archiveDescription", { count: 1 })
        }
        confirmLabel={
          isArchived
            ? tProducts("actions.restore")
            : tProducts("actions.archive")
        }
        pendingLabel={tProducts("bulkConfirm.pending")}
        errorTitle={tProducts("bulkConfirm.errorTitle")}
        isPending={bulkStatusMutation.isPending}
        error={bulkStatusMutation.error}
        onOpenChange={setPendingArchiveProduct}
        onConfirm={handleToggleArchive}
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
