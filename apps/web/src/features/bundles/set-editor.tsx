"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  computeBundleSellableStock,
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
  Layers,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useFeatureFlags } from "@/components/layout/auth-context";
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
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
  useProductDetail,
  useUpdateProductMutation,
  useUpdateVariantMutation,
} from "@/features/products/use-products-queries";
import { VariantOfferPickerDialog } from "@/features/products/variant-offer-picker-dialog";
import { VariantOffersList } from "@/features/products/variant-offers-list";
import { formatMoney } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import {
  BundleComponentsEditor,
  bundleSummaryToDraft,
  type BundleComponentDraft,
} from "./bundle-components-editor";
import { BundleBadge } from "./bundle-stock-badge";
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

function SetEditorBody({
  product,
  primaryVariant,
  listings,
  marketplaceIntegrations,
}: {
  readonly product: ProductSummary;
  readonly primaryVariant: ProductVariant;
  readonly listings: readonly ProductListing[];
  readonly marketplaceIntegrations: readonly Integration[];
}) {
  const t = useTranslations("bundles");
  const tProducts = useTranslations("products");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { purchaseCost: purchaseCostEnabled } = useFeatureFlags();

  const updateProductMutation = useUpdateProductMutation(product.id);
  const updateVariantMutation = useUpdateVariantMutation(product.id);
  const updateComponentsMutation = useUpdateBundleComponentsMutation(
    product.id,
  );
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const deleteProductMutation = useDeleteProductMutation();

  const [name, setName] = useState(product.name);
  const [sku, setSku] = useState(primaryVariant.sku);
  const [ean, setEan] = useState(primaryVariant.ean ?? "");
  const [priceGross, setPriceGross] = useState(
    formatPriceInput(primaryVariant.priceGross),
  );
  const [currency, setCurrency] = useState(primaryVariant.currency);
  const [componentsDraft, setComponentsDraft] = useState<
    readonly BundleComponentDraft[]
  >(() => (primaryVariant.bundleComponents ?? []).map(bundleSummaryToDraft));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [offerPickerOpen, setOfferPickerOpen] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const initialComponentsSignature = useMemo(
    () => serializeComponentsSignature(primaryVariant.bundleComponents ?? []),
    [primaryVariant.bundleComponents],
  );
  const currentComponentsSignature = useMemo(
    () => serializeComponentsSignature(componentsDraft),
    [componentsDraft],
  );

  const parsedPrice = Number(priceGross.replace(",", "."));
  const normalizedName = name.trim();
  const normalizedSku = sku.trim();
  const normalizedEan = ean.trim();
  const normalizedCurrency = currency.trim().toUpperCase();

  const productChanged = normalizedName !== product.name;
  const variantChanged =
    normalizedSku !== primaryVariant.sku ||
    (normalizedEan || null) !== (primaryVariant.ean ?? null) ||
    (Number.isFinite(parsedPrice) &&
      Math.abs(parsedPrice - Number(primaryVariant.priceGross)) > 0.0001) ||
    normalizedCurrency !== primaryVariant.currency.toUpperCase();
  const componentsChanged =
    currentComponentsSignature !== initialComponentsSignature;
  const isDirty = productChanged || variantChanged || componentsChanged;

  const calculation = useMemo(
    () => computeBundleSellableStock(componentsDraft),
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
    if (!purchaseCostEnabled || componentsDraft.length === 0) {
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
  }, [componentsDraft, purchaseCostEnabled]);

  const isSaving =
    updateProductMutation.isPending ||
    updateVariantMutation.isPending ||
    updateComponentsMutation.isPending;

  const isArchived = product.status === ProductStatus.ARCHIVED;
  const primaryVariantListings = useMemo(
    () => listings.filter((listing) => listing.variantId === primaryVariant.id),
    [listings, primaryVariant.id],
  );
  const canDelete = primaryVariantListings.length === 0;

  const handleSaveAll = async () => {
    if (!normalizedName || !normalizedSku) {
      setValidationError(t("nameAndSkuRequired"));
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setValidationError(t("invalidPrice"));
      return;
    }
    if (componentsDraft.length === 0) {
      setValidationError(t("atLeastOneComponentError"));
      return;
    }
    setValidationError(null);
    setSaveError(null);

    try {
      const promises: Promise<unknown>[] = [];
      if (productChanged) {
        promises.push(
          updateProductMutation.mutateAsync({
            name: normalizedName,
          }),
        );
      }
      if (variantChanged || productChanged) {
        promises.push(
          updateVariantMutation.mutateAsync({
            variantId: primaryVariant.id,
            payload: {
              name: normalizedName,
              sku: normalizedSku,
              ean: normalizedEan || null,
              priceGross: parsedPrice,
              currency: normalizedCurrency || "PLN",
            },
          }),
        );
      }
      if (componentsChanged) {
        promises.push(
          updateComponentsMutation.mutateAsync({
            variantId: primaryVariant.id,
            payload: {
              components: componentsDraft.map((item) => ({
                componentVariantId: item.componentVariantId,
                quantity: item.quantity,
              })),
            },
          }),
        );
      }
      await Promise.all(promises);
      toast.success(t("allSavedTitle"), t("allSavedDescription"));
    } catch (err) {
      setSaveError(
        err instanceof Error ? err : new Error(t("saveAllErrorTitle")),
      );
    }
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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <Link
            href="/sets"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            <span>{t("backToSets")}</span>
          </Link>

          <div className="flex items-center gap-3">
            <EntityThumbnail
              src={product.imageUrl ?? primaryVariant.imageUrl}
              alt={product.name}
              size="md"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
                  {product.name}
                </h1>
                <BundleBadge componentCount={componentsDraft.length} />
                <StatusBadge
                  label={tProducts(`status.${product.status}`)}
                  tone={mapProductStatusTone(product.status)}
                />
              </div>
              <p className="font-mono text-xs text-muted-foreground">
                {primaryVariant.sku}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty ? (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {t("unsavedChangesHint")}
            </span>
          ) : null}

          <Button
            type="button"
            disabled={isSaving || !isDirty || componentsDraft.length === 0}
            onClick={() => void handleSaveAll()}
          >
            <Save aria-hidden="true" className="size-4" />
            <span>
              {isSaving ? t("savingAllChanges") : t("saveAllChanges")}
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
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
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={!canDelete}
            title={!canDelete ? t("deleteSetBlockedLinked") : undefined}
            className={cn(
              canDelete && "text-destructive hover:text-destructive",
            )}
            onClick={() => {
              deleteProductMutation.reset();
              setConfirmDeleteOpen(true);
            }}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            <span>{t("deleteSet")}</span>
          </Button>
        </div>
      </div>

      {saveError ? (
        <ProblemAlert title={t("saveAllErrorTitle")} error={saveError} />
      ) : null}

      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4",
          componentsDraft.length === 0
            ? "border-dashed bg-muted/20"
            : calculation.sellable === 0
              ? "border-destructive/40 bg-destructive/5"
              : "border-violet-500/30 bg-violet-500/5",
        )}
      >
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-lg",
              calculation.sellable === 0 && componentsDraft.length > 0
                ? "bg-destructive/15 text-destructive"
                : "bg-violet-500/15 text-violet-700 dark:text-violet-300",
            )}
          >
            <Layers aria-hidden="true" className="size-5" />
          </div>
          <div>
            <p className="text-lg font-semibold text-foreground tabular-nums">
              {t("summaryAvailable", { count: calculation.sellable })}
            </p>
            <p className="text-sm text-muted-foreground">
              {calculation.bottleneck
                ? t("bottleneckBanner", {
                    name: calculation.bottleneck.productName,
                    stock: calculation.bottleneck.sellableStock,
                  })
                : t("emptyHint")}
            </p>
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
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-7">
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

        <Card className="lg:col-span-5">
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

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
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
    </div>
  );
}

export function SetEditor({ setId }: SetEditorProps) {
  const t = useTranslations("bundles");
  const router = useRouter();
  const detailQuery = useProductDetail(setId);
  const integrationsQuery = useIntegrationsListQuery();

  const product = detailQuery.data?.product;
  const primaryVariant = product?.variants[0] ?? null;
  const isStandardProduct =
    primaryVariant !== null &&
    primaryVariant.kind !== ProductVariantKind.BUNDLE;

  useEffect(() => {
    if (product && isStandardProduct) {
      router.replace(`/products/${encodeURIComponent(product.id)}`);
    }
  }, [isStandardProduct, product, router]);

  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );

  if (detailQuery.isLoading || isStandardProduct) {
    return <QueryLoadingCard loadingLabel={t("pageTitle")} />;
  }

  if (detailQuery.isError || !product || !primaryVariant) {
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
      key={`${product.id}:${product.updatedAt}:${primaryVariant.updatedAt}`}
      product={product}
      primaryVariant={primaryVariant}
      listings={detailQuery.data?.listings ?? []}
      marketplaceIntegrations={marketplaceIntegrations}
    />
  );
}
