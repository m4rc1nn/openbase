"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ProductStatus,
  ProductVariantKind,
  type Integration,
  type ProductListing,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  MoreHorizontal,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/layout/auth-context";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { SetThumbnail } from "@/components/openbase/set-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { StickyActionBar } from "@/components/openbase/sticky-action-bar";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
  useProductDetail,
  useUpdateProductMutation,
  useUpdateVariantMutation,
} from "@/features/products/use-products-queries";
import {
  computeVariantMargin,
  getMarginToneClass,
} from "@/features/products/margin";
import { VariantOfferPickerDialog } from "@/features/products/variant-offer-picker-dialog";
import { VariantOffersList } from "@/features/products/variant-offers-list";
import { formatMoney, formatNumber, parseDecimalInput } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import {
  BundleComponentsEditor,
  bundleSummaryToDraft,
  type BundleComponentDraft,
} from "./bundle-components-editor";
import { BundleBadge, analyzeBundleAvailability } from "./bundle-stock-badge";
import { useUpdateBundleComponentsMutation } from "./use-bundles-queries";

export interface SetEditorProps {
  readonly setId: string;
}

function serializeComponentsSignature(
  components: readonly {
    readonly componentVariantId: string;
    readonly quantity: number;
  }[],
): string {
  return [...components]
    .sort((a, b) => a.componentVariantId.localeCompare(b.componentVariantId))
    .map((c) => `${c.componentVariantId}:${c.quantity}`)
    .join("|");
}

function formatPriceInput(raw: string): string {
  const num = Number(raw);
  return Number.isFinite(num) ? num.toFixed(2) : raw;
}

interface SetBaseline {
  readonly name: string;
  readonly sku: string;
  readonly ean: string | null;
  readonly priceGross: string;
  readonly currency: string;
  readonly componentsSignature: string;
}

function SetEditorBody({
  product,
  primaryVariant,
  bundleVariants,
  listings,
  marketplaceIntegrations,
}: {
  readonly product: ProductSummary;
  readonly primaryVariant: ProductVariant;
  readonly bundleVariants: readonly ProductVariant[];
  readonly listings: readonly ProductListing[];
  readonly marketplaceIntegrations: readonly Integration[];
}) {
  const t = useTranslations("bundles");
  const tProducts = useTranslations("products");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { user, features } = useAuth();
  const canViewMargin =
    features.purchaseCost && Boolean(user?.scopes.includes("analytics:read"));

  const updateProductMutation = useUpdateProductMutation(product.id);
  const updateVariantMutation = useUpdateVariantMutation(product.id);
  const updateComponentsMutation = useUpdateBundleComponentsMutation(
    product.id,
  );
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const deleteProductMutation = useDeleteProductMutation();

  const [baseline, setBaseline] = useState<SetBaseline>(() => ({
    name: product.name,
    sku: primaryVariant.sku,
    ean: primaryVariant.ean ?? null,
    priceGross: formatPriceInput(primaryVariant.priceGross),
    currency: primaryVariant.currency.toUpperCase(),
    componentsSignature: serializeComponentsSignature(
      primaryVariant.bundleComponents ?? [],
    ),
  }));
  const [name, setName] = useState(baseline.name);
  const [sku, setSku] = useState(baseline.sku);
  const [ean, setEan] = useState(baseline.ean ?? "");
  const [priceGross, setPriceGross] = useState(baseline.priceGross);
  const [currency, setCurrency] = useState(baseline.currency);
  const [componentsDraft, setComponentsDraft] = useState<
    readonly BundleComponentDraft[]
  >(() => (primaryVariant.bundleComponents ?? []).map(bundleSummaryToDraft));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [offerPickerOpen, setOfferPickerOpen] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const currentComponentsSignature = useMemo(
    () => serializeComponentsSignature(componentsDraft),
    [componentsDraft],
  );

  const trimmedPrice = priceGross.trim();
  const parsedPrice = parseDecimalInput(trimmedPrice) ?? Number.NaN;
  const isPriceValid =
    trimmedPrice.length > 0 && Number.isFinite(parsedPrice) && parsedPrice >= 0;
  const normalizedName = name.trim();
  const normalizedSku = sku.trim();
  const normalizedEan = ean.trim();
  const normalizedCurrency = currency.trim().toUpperCase();

  const productChanged = normalizedName !== baseline.name;
  const variantChanged =
    normalizedSku !== baseline.sku ||
    (normalizedEan || null) !== baseline.ean ||
    (isPriceValid &&
      Math.abs(parsedPrice - Number(baseline.priceGross)) > 0.0001) ||
    normalizedCurrency !== baseline.currency;
  const componentsChanged =
    currentComponentsSignature !== baseline.componentsSignature;
  const isDirty = productChanged || variantChanged || componentsChanged;

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const analysis = useMemo(
    () => analyzeBundleAvailability(componentsDraft),
    [componentsDraft],
  );

  const totalWeightGrams = useMemo(() => {
    let total = 0;
    let hasAny = false;
    for (const item of componentsDraft) {
      if (item.weightGrams !== null && item.weightGrams > 0) {
        hasAny = true;
        total += item.weightGrams * item.quantity;
      }
    }
    return hasAny ? total : null;
  }, [componentsDraft]);

  const totalPurchaseCost = useMemo(() => {
    if (!canViewMargin || componentsDraft.length === 0) {
      return null;
    }
    let cents = 0;
    let sharedCurrency: string | null = null;
    for (const item of componentsDraft) {
      if (item.purchasePriceGross === null) {
        return null;
      }
      const parsed = Number(item.purchasePriceGross);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return null;
      }
      const curr = item.currency.toUpperCase();
      if (sharedCurrency === null) {
        sharedCurrency = curr;
      } else if (sharedCurrency !== curr) {
        return null;
      }
      cents += Math.round(parsed * 100) * item.quantity;
    }
    if (!sharedCurrency) {
      return null;
    }
    return { amount: (cents / 100).toFixed(2), currency: sharedCurrency };
  }, [componentsDraft, canViewMargin]);

  const setMargin = useMemo(() => {
    if (
      !canViewMargin ||
      !totalPurchaseCost ||
      !isPriceValid ||
      totalPurchaseCost.currency !== (normalizedCurrency || "PLN")
    ) {
      return null;
    }
    return computeVariantMargin(parsedPrice, totalPurchaseCost.amount);
  }, [
    canViewMargin,
    totalPurchaseCost,
    isPriceValid,
    normalizedCurrency,
    parsedPrice,
  ]);

  const isSaving =
    updateProductMutation.isPending ||
    updateVariantMutation.isPending ||
    updateComponentsMutation.isPending;

  const isArchived = product.status === ProductStatus.ARCHIVED;
  const primaryVariantListings = useMemo(
    () => listings.filter((listing) => listing.variantId === primaryVariant.id),
    [listings, primaryVariant.id],
  );
  const canDelete = listings.length === 0;

  const handleSaveAll = async () => {
    if (!normalizedName || !normalizedSku) {
      setValidationError(t("nameAndSkuRequired"));
      return;
    }
    if (!isPriceValid) {
      setValidationError(t("invalidPrice"));
      return;
    }
    if (componentsDraft.length === 0) {
      setValidationError(t("atLeastOneComponentError"));
      return;
    }
    setValidationError(null);
    setSaveError(null);

    const shouldUpdateProduct = productChanged;
    const shouldUpdateVariant = variantChanged || productChanged;
    const shouldUpdateComponents = componentsChanged;
    const nextCurrency = normalizedCurrency || "PLN";
    const nextEan = normalizedEan || null;
    const submittedComponents = componentsDraft.map((item) => ({
      componentVariantId: item.componentVariantId,
      quantity: item.quantity,
    }));

    let firstError: Error | null = null;
    const tasks: Promise<void>[] = [];

    if (shouldUpdateProduct) {
      tasks.push(
        updateProductMutation
          .mutateAsync({ name: normalizedName })
          .then((savedProduct) => {
            setBaseline((prev) => ({ ...prev, name: savedProduct.name }));
            setName(savedProduct.name);
          })
          .catch((err) => {
            if (!firstError) {
              firstError =
                err instanceof Error ? err : new Error(t("saveAllErrorTitle"));
            }
          }),
      );
    }

    if (shouldUpdateVariant) {
      tasks.push(
        updateVariantMutation
          .mutateAsync({
            variantId: primaryVariant.id,
            payload: {
              name: normalizedName,
              sku: normalizedSku,
              ean: nextEan,
              priceGross: parsedPrice,
              currency: nextCurrency,
            },
          })
          .then((savedVariant) => {
            const formattedPrice = formatPriceInput(savedVariant.priceGross);
            const upperCurrency = savedVariant.currency.toUpperCase();
            setBaseline((prev) => ({
              ...prev,
              sku: savedVariant.sku,
              ean: savedVariant.ean ?? null,
              priceGross: formattedPrice,
              currency: upperCurrency,
            }));
            setSku(savedVariant.sku);
            setEan(savedVariant.ean ?? "");
            setPriceGross(formattedPrice);
            setCurrency(upperCurrency);
          })
          .catch((err) => {
            if (!firstError) {
              firstError =
                err instanceof Error ? err : new Error(t("saveAllErrorTitle"));
            }
          }),
      );
    }

    if (shouldUpdateComponents) {
      tasks.push(
        updateComponentsMutation
          .mutateAsync({
            variantId: primaryVariant.id,
            payload: {
              components: submittedComponents,
            },
          })
          .then((savedVariant) => {
            const savedComponents = savedVariant.bundleComponents ?? [];
            const savedSignature =
              serializeComponentsSignature(savedComponents);
            setBaseline((prev) => ({
              ...prev,
              componentsSignature: savedSignature,
            }));
            if (savedComponents.length > 0) {
              setComponentsDraft(savedComponents.map(bundleSummaryToDraft));
            }
          })
          .catch((err) => {
            if (!firstError) {
              firstError =
                err instanceof Error ? err : new Error(t("saveAllErrorTitle"));
            }
          }),
      );
    }

    await Promise.all(tasks);

    if (firstError) {
      setSaveError(firstError);
      return;
    }

    toast.success(t("allSavedTitle"), t("allSavedDescription"));
  };

  const handleConfirmArchive = () => {
    const nextStatus = isArchived
      ? ProductStatus.ACTIVE
      : ProductStatus.ARCHIVED;
    bulkStatusMutation.mutate(
      { productIds: [product.id], status: nextStatus },
      {
        onSuccess: () => {
          setConfirmArchiveOpen(false);
          toast.success(isArchived ? t("restoredToast") : t("archivedToast"));
        },
      },
    );
  };

  const handleConfirmDelete = () => {
    deleteProductMutation.mutate(product.id, {
      onSuccess: () => {
        setConfirmDeleteOpen(false);
        toast.success(t("deletedToast"));
        router.push("/sets");
      },
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={product.name}
        description={primaryVariant.sku}
        backHref="/sets"
        backLabel={t("backToSets")}
        actions={
          <>
            <BundleBadge componentCount={componentsDraft.length} />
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
                    aria-label={t("actionsAria")}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  onClick={() => {
                    bulkStatusMutation.reset();
                    setConfirmArchiveOpen(true);
                  }}
                >
                  {isArchived ? (
                    <ArchiveRestore aria-hidden="true" className="size-4" />
                  ) : (
                    <Archive aria-hidden="true" className="size-4" />
                  )}
                  <span>{isArchived ? t("restoreSet") : t("archiveSet")}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!canDelete}
                  title={!canDelete ? t("deleteSetBlockedLinked") : undefined}
                  onClick={() => {
                    deleteProductMutation.reset();
                    setConfirmDeleteOpen(true);
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span>{t("deleteSet")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {bundleVariants.length > 1 ? (
        <div
          role="navigation"
          aria-label={t("pageTitle")}
          className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2"
        >
          {bundleVariants.map((variant) => {
            const isSelected = variant.id === primaryVariant.id;
            return (
              <Link
                key={variant.id}
                href={`/sets/${encodeURIComponent(product.id)}?variantId=${encodeURIComponent(variant.id)}`}
                aria-current={isSelected ? "page" : undefined}
                className={cn(
                  buttonVariants({
                    variant: isSelected ? "default" : "outline",
                    size: "sm",
                  }),
                  "font-mono text-xs",
                )}
              >
                {variant.sku}
              </Link>
            );
          })}
        </div>
      ) : null}

      {saveError ? (
        <ProblemAlert title={t("saveAllErrorTitle")} error={saveError} />
      ) : null}

      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3",
          componentsDraft.length === 0
            ? "border-dashed bg-muted/20"
            : analysis.isOutOfStock
              ? "border-destructive/40 bg-destructive/5"
              : "border-violet-500/30 bg-violet-500/5",
        )}
      >
        <div className="flex items-center gap-3">
          <SetThumbnail
            images={componentsDraft.map((c) => c.imageUrl)}
            fallbackSrc={product.imageUrl ?? primaryVariant.imageUrl}
            alt={product.name}
            size="md"
          />
          <div>
            <p className="text-lg font-semibold text-foreground tabular-nums">
              {t("summaryAvailable", { count: analysis.sellable })}
            </p>
            {componentsDraft.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("emptyHint")}</p>
            ) : analysis.isOutOfStock && analysis.bottleneck ? (
              <p className="text-sm text-destructive">
                {t("outOfStockBanner", {
                  name: analysis.bottleneck.productName,
                  stock: analysis.bottleneck.sellableStock,
                })}
              </p>
            ) : analysis.hasStrictBottleneck && analysis.bottleneck ? (
              <p className="text-sm text-muted-foreground">
                {t("bottleneckBanner", {
                  name: analysis.bottleneck.productName,
                  stock: analysis.bottleneck.sellableStock,
                })}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          {totalWeightGrams !== null ? (
            <Badge variant="outline" className="px-2.5 py-1 text-xs">
              {t("summaryWeight", { grams: totalWeightGrams })}
            </Badge>
          ) : null}
          {totalPurchaseCost ? (
            <Badge variant="outline" className="px-2.5 py-1 text-xs">
              {t("summaryCost", {
                cost: formatMoney(
                  totalPurchaseCost.amount,
                  totalPurchaseCost.currency,
                  locale,
                ),
              })}
            </Badge>
          ) : null}
          {setMargin && totalPurchaseCost ? (
            <Badge
              variant="outline"
              className={cn(
                "px-2.5 py-1 text-xs font-medium",
                getMarginToneClass(
                  setMargin.profitPerUnit,
                  setMargin.marginPercent,
                ),
              )}
            >
              {setMargin.marginPercent !== null
                ? t("summaryMargin", {
                    profit: `${setMargin.profitPerUnit > 0 ? "+" : ""}${formatMoney(
                      setMargin.profitPerUnit,
                      totalPurchaseCost.currency,
                      locale,
                    )}`,
                    percent: formatNumber(setMargin.marginPercent, locale, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    }),
                  })
                : t("summaryMarginNoPct", {
                    profit: `${setMargin.profitPerUnit > 0 ? "+" : ""}${formatMoney(
                      setMargin.profitPerUnit,
                      totalPurchaseCost.currency,
                      locale,
                    )}`,
                  })}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="min-w-0 lg:col-span-7">
          <CardHeader>
            <CardTitle>{t("editorHeading")}</CardTitle>
            <CardDescription>{t("editorDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <BundleComponentsEditor
              value={componentsDraft}
              onChange={setComponentsDraft}
              excludeVariantId={primaryVariant.id}
              hideSummary
              errorText={validationError}
            />
          </CardContent>
        </Card>

        <Card className="min-w-0 lg:col-span-5">
          <CardHeader>
            <CardTitle>{t("detailsHeading")}</CardTitle>
            <CardDescription>{t("detailsDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="set-editor-name"
                className="text-sm font-medium text-foreground"
              >
                {t("fieldName")}
              </label>
              <Input
                id="set-editor-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("fieldNamePlaceholder")}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="set-editor-sku"
                className="text-sm font-medium text-foreground"
              >
                {t("fieldSku")}
              </label>
              <Input
                id="set-editor-sku"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="set-editor-ean"
                className="text-sm font-medium text-foreground"
              >
                {t("fieldEan")}
              </label>
              <Input
                id="set-editor-ean"
                value={ean}
                onChange={(e) => setEan(e.target.value)}
                placeholder={t("fieldEanPlaceholder")}
                className="font-mono"
              />
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="set-editor-price"
                  className="text-sm font-medium text-foreground"
                >
                  {t("fieldPrice")}
                </label>
                <Input
                  id="set-editor-price"
                  type="text"
                  inputMode="decimal"
                  value={priceGross}
                  onChange={(e) => setPriceGross(e.target.value)}
                  className="tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="set-editor-currency"
                  className="text-sm font-medium text-foreground"
                >
                  {t("fieldCurrency")}
                </label>
                <Input
                  id="set-editor-currency"
                  value={currency}
                  maxLength={3}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="font-mono uppercase"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>
              {t("offersHeading")} ({primaryVariantListings.length})
            </CardTitle>
            <CardDescription>{t("offersDescription")}</CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setOfferPickerOpen(true)}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{t("connectOffer")}</span>
          </Button>
        </CardHeader>
        <CardContent>
          <VariantOffersList
            productId={product.id}
            variant={primaryVariant}
            listings={primaryVariantListings}
            emptyLabel={t("emptyOffers")}
          />
        </CardContent>
      </Card>

      <VariantOfferPickerDialog
        open={offerPickerOpen}
        productId={product.id}
        productName={product.name}
        productImageUrl={product.imageUrl}
        variant={primaryVariant}
        marketplaceIntegrations={marketplaceIntegrations}
        onOpenChange={setOfferPickerOpen}
      />

      <ConfirmActionDialog
        open={confirmArchiveOpen}
        tone="default"
        title={isArchived ? t("restoreConfirmTitle") : t("archiveConfirmTitle")}
        description={
          isArchived
            ? t("restoreConfirmDescription", { name: product.name })
            : t("archiveConfirmDescription", { name: product.name })
        }
        confirmLabel={isArchived ? t("restoreSet") : t("archiveSet")}
        pendingLabel={t("savingAllChanges")}
        errorTitle={t("actionErrorTitle")}
        isPending={bulkStatusMutation.isPending}
        error={bulkStatusMutation.error}
        onOpenChange={setConfirmArchiveOpen}
        onConfirm={handleConfirmArchive}
      />

      <ConfirmActionDialog
        open={confirmDeleteOpen}
        title={t("deleteConfirmTitle")}
        description={t("deleteConfirmDescription", {
          name: product.name,
          sku: primaryVariant.sku,
        })}
        confirmLabel={t("deleteSet")}
        pendingLabel={t("savingAllChanges")}
        errorTitle={t("actionErrorTitle")}
        isPending={deleteProductMutation.isPending}
        error={deleteProductMutation.error}
        onOpenChange={setConfirmDeleteOpen}
        onConfirm={handleConfirmDelete}
      />

      <StickyActionBar
        ariaLabel={product.name}
        summary={
          <span className="text-xs font-medium text-foreground tabular-nums">
            {t("summaryAvailable", { count: analysis.sellable })}
          </span>
        }
        statusNotice={
          validationError ? (
            <span className="text-xs font-medium text-destructive">
              {validationError}
            </span>
          ) : isDirty ? (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {t("unsavedChangesHint")}
            </span>
          ) : null
        }
        primaryActions={
          <Button
            type="button"
            size="sm"
            disabled={
              isSaving ||
              !isDirty ||
              !isPriceValid ||
              !normalizedName ||
              !normalizedSku ||
              componentsDraft.length === 0
            }
            onClick={() => void handleSaveAll()}
          >
            <Save aria-hidden="true" className="size-3.5" />
            <span>
              {isSaving ? t("savingAllChanges") : t("saveAllChanges")}
            </span>
          </Button>
        }
      />
    </div>
  );
}

export function SetEditor({ setId }: SetEditorProps) {
  const t = useTranslations("bundles");
  const router = useRouter();
  const searchParams = useSearchParams();
  const detailQuery = useProductDetail(setId);
  const integrationsQuery = useIntegrationsListQuery();

  const urlVariantId = searchParams.get("variantId");
  const product = detailQuery.data?.product;

  const bundleVariants = useMemo(
    () =>
      (product?.variants ?? []).filter(
        (v) => v.kind === ProductVariantKind.BUNDLE,
      ),
    [product?.variants],
  );

  const requestedVariant = useMemo(() => {
    if (!product || !urlVariantId) {
      return null;
    }
    return product.variants.find((v) => v.id === urlVariantId) ?? null;
  }, [product, urlVariantId]);

  const shouldRedirectToProducts = Boolean(
    product &&
    (bundleVariants.length === 0 ||
      (requestedVariant !== null &&
        requestedVariant.kind !== ProductVariantKind.BUNDLE)),
  );

  const activeBundleVariant = useMemo(() => {
    if (bundleVariants.length === 0) {
      return null;
    }
    if (
      requestedVariant &&
      requestedVariant.kind === ProductVariantKind.BUNDLE
    ) {
      return requestedVariant;
    }
    return bundleVariants[0] ?? null;
  }, [bundleVariants, requestedVariant]);

  useEffect(() => {
    if (!product || !shouldRedirectToProducts) {
      return;
    }
    if (
      requestedVariant &&
      requestedVariant.kind !== ProductVariantKind.BUNDLE
    ) {
      router.replace(
        `/products/${encodeURIComponent(product.id)}?variantId=${encodeURIComponent(requestedVariant.id)}`,
      );
      return;
    }
    router.replace(`/products/${encodeURIComponent(product.id)}`);
  }, [product, requestedVariant, router, shouldRedirectToProducts]);

  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );

  if (detailQuery.isLoading || shouldRedirectToProducts) {
    return <QueryLoadingCard loadingLabel={t("pageTitle")} />;
  }

  if (detailQuery.isError || !product || !activeBundleVariant) {
    return (
      <div className="space-y-4">
        <Link
          href="/sets"
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          <span>{t("backToSets")}</span>
        </Link>
        <QueryErrorCard
          title={t("notFoundTitle")}
          error={detailQuery.error ?? new Error(t("notFoundTitle"))}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  return (
    <SetEditorBody
      key={`${product.id}:${activeBundleVariant.id}`}
      product={product}
      primaryVariant={activeBundleVariant}
      bundleVariants={bundleVariants}
      listings={detailQuery.data?.listings ?? []}
      marketplaceIntegrations={marketplaceIntegrations}
    />
  );
}
