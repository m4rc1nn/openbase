"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BULK_EDIT_DIRECT_URL_IDS_LIMIT,
  BulkEditEntityType,
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
  type StorageVariantRow,
} from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  Download,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  TableProperties,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useBulkEditHandoff } from "@/components/bulk-edit";
import {
  DataTableBulkBar,
  DataTableEmptyState,
  DataTableSkeleton,
  resolveQueryLimit,
  useEntitySelection,
} from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/layout/auth-context";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { isApiProblemError } from "@/lib/api/errors";
import { useHumanError } from "@/lib/api/use-human-error";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";
import {
  buildProductsUrl,
  countActiveProductFilters,
  parseProductsSearchParams,
  serializeProductFiltersKey,
  type ProductsUrlPatch,
} from "./filters";
import { summarizeProductStock } from "./price-summary";
import {
  DeleteProductConfirmDialog,
  DeleteVariantConfirmDialog,
} from "./product-delete-dialogs";
import { ProductExpandedRow } from "./product-expanded-row";
import { ProductFormDialog } from "./product-form-dialog";
import { ProductsTable } from "./products-table";
import { ProductsToolbar } from "./products-toolbar";
import { StorageVariantExpandedRow } from "./storage-variant-expanded-row";
import { StorageVariantsTable } from "./storage-variants-table";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
  useDeleteVariantMutation,
  useDuplicateProductMutation,
  useInfiniteProducts,
  useInfiniteStorageVariants,
} from "./use-products-queries";
import { VariantFormDialog } from "./variant-form-dialog";
import { VariantOfferPickerDialog } from "./variant-offer-picker-dialog";
import { VariantStockAdjustmentDialog } from "./variant-stock-adjustment-dialog";

type PendingBulkStatus = {
  readonly status: ProductStatus;
  readonly products: readonly ProductSummary[];
};

type ActiveVariantAction = {
  readonly productId: string;
  readonly productName: string;
  readonly productImageUrl?: string | null;
  readonly variant: ProductVariant;
  readonly existingSkus?: readonly string[];
};

export function ProductsCatalog() {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const { presentError } = useHumanError();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
  const router = useRouter();
  const pathname = usePathname() ?? "/products";
  const searchParams = useSearchParams();

  const storageViewMode = useUiStore((s) => s.storageViewMode);
  const setStorageViewMode = useUiStore((s) => s.setStorageViewMode);

  const { filters, pageSize, productId } = useMemo(
    () => parseProductsSearchParams(searchParams),
    [searchParams],
  );
  const filtersKey = useMemo(
    () => `${storageViewMode}:${serializeProductFiltersKey(filters)}`,
    [filters, storageViewMode],
  );
  const activeFilterCount = useMemo(
    () => countActiveProductFilters(filters),
    [filters],
  );

  const selection = useEntitySelection(filtersKey);
  const [createOpen, setCreateOpen] = useState(false);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(
    () => productId ?? null,
  );
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(
    null,
  );
  const [adjustingStock, setAdjustingStock] =
    useState<ActiveVariantAction | null>(null);
  const [connectingOffer, setConnectingOffer] =
    useState<ActiveVariantAction | null>(null);
  const [addingVariantForProduct, setAddingVariantForProduct] =
    useState<ProductSummary | null>(null);
  const [duplicatingVariant, setDuplicatingVariant] =
    useState<ActiveVariantAction | null>(null);
  const [pendingDeleteVariant, setPendingDeleteVariant] =
    useState<ActiveVariantAction | null>(null);
  const [pendingDeleteProduct, setPendingDeleteProduct] =
    useState<ProductSummary | null>(null);
  const [pendingBulkStatus, setPendingBulkStatus] =
    useState<PendingBulkStatus | null>(null);

  const isVariantsMode = storageViewMode === "variants";

  const productsQuery = useInfiniteProducts(
    {
      ...filters,
      limit: resolveQueryLimit(pageSize),
      kind: ProductVariantKind.STANDARD,
    },
    !isVariantsMode,
  );
  const variantsQuery = useInfiniteStorageVariants(
    {
      status: filters.status,
      stockStatus: filters.stockStatus,
      expiryStatus: filters.expiryStatus,
      nearExpiryOnly: filters.nearExpiryOnly,
      integrationId: filters.integrationId,
      search: filters.search,
      limit: resolveQueryLimit(pageSize),
    },
    isVariantsMode,
  );

  const { openBulkEdit, isPreparing: isPreparingBulkEdit } = useBulkEditHandoff(
    {
      entityType: BulkEditEntityType.PRODUCTS,
      targetPath: "/products/bulk-edit",
    },
  );
  const integrationsQuery = useIntegrationsListQuery();
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const duplicateProductMutation = useDuplicateProductMutation();
  const deleteProductMutation = useDeleteProductMutation();
  const deleteVariantMutation = useDeleteVariantMutation(
    pendingDeleteVariant?.productId ?? "",
  );

  const loadedProducts = useMemo(
    () =>
      (productsQuery.data?.pages.flatMap((p) => p.data) ?? []).map(
        (product) => ({
          ...product,
          variants: product.variants.filter(
            (v) => v.kind !== ProductVariantKind.BUNDLE,
          ),
        }),
      ),
    [productsQuery.data],
  );
  const loadedVariants = useMemo(
    () => variantsQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [variantsQuery.data],
  );

  const totalCount = isVariantsMode
    ? variantsQuery.data?.pages[0]?.pageInfo.totalCount
    : productsQuery.data?.pages[0]?.pageInfo.totalCount;

  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );

  const selectedProducts = useMemo(
    () =>
      isVariantsMode
        ? []
        : loadedProducts.filter((p) => Boolean(selection.rowSelection[p.id])),
    [isVariantsMode, loadedProducts, selection.rowSelection],
  );
  const selectedVariants = useMemo(
    () =>
      isVariantsMode
        ? loadedVariants.filter((v) => Boolean(selection.rowSelection[v.id]))
        : [],
    [isVariantsMode, loadedVariants, selection.rowSelection],
  );
  const selectedActiveCount = useMemo(
    () =>
      isVariantsMode
        ? selectedVariants.filter(
            (v) => v.productStatus === ProductStatus.ACTIVE,
          ).length
        : selectedProducts.filter((p) => p.status === ProductStatus.ACTIVE)
            .length,
    [isVariantsMode, selectedProducts, selectedVariants],
  );
  const selectedArchivedCount = useMemo(
    () =>
      isVariantsMode
        ? selectedVariants.filter(
            (v) => v.productStatus === ProductStatus.ARCHIVED,
          ).length
        : selectedProducts.filter((p) => p.status === ProductStatus.ARCHIVED)
            .length,
    [isVariantsMode, selectedProducts, selectedVariants],
  );

  const handleFilterChange = useCallback(
    (patch: ProductsUrlPatch, mode: "push" | "replace") => {
      const nextUrl = buildProductsUrl(pathname, searchParams, patch);
      if (mode === "push") {
        router.push(nextUrl, { scroll: false });
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const handleClearFilters = useCallback(() => {
    const nextUrl = buildProductsUrl(pathname, searchParams, {
      status: null,
      stockStatus: null,
      expiryStatus: null,
      nearExpiryOnly: null,
      integrationId: null,
      search: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleToggleExpandProduct = useCallback((targetProductId: string) => {
    setExpandedProductId((prev) =>
      prev === targetProductId ? null : targetProductId,
    );
  }, []);

  const handleToggleExpandVariant = useCallback((targetVariantId: string) => {
    setExpandedVariantId((prev) =>
      prev === targetVariantId ? null : targetVariantId,
    );
  }, []);

  const handleConfirmDeleteVariant = useCallback(
    ({ unlinkListings }: { readonly unlinkListings: boolean }) => {
      if (!pendingDeleteVariant) return;
      deleteVariantMutation.mutate(
        {
          variantId: pendingDeleteVariant.variant.id,
          unlinkListings,
        },
        {
          onSuccess: () => {
            setPendingDeleteVariant(null);
            toast.success(t("toasts.variantDeletedTitle"));
          },
        },
      );
    },
    [deleteVariantMutation, pendingDeleteVariant, t, toast],
  );

  const handleConfirmDeleteProduct = useCallback(
    ({ unlinkListings }: { readonly unlinkListings: boolean }) => {
      if (!pendingDeleteProduct) return;
      deleteProductMutation.mutate(
        {
          productId: pendingDeleteProduct.id,
          unlinkListings,
        },
        {
          onSuccess: () => {
            setPendingDeleteProduct(null);
            toast.success(t("toasts.deletedTitle"));
          },
        },
      );
    },
    [deleteProductMutation, pendingDeleteProduct, t, toast],
  );

  const handleDuplicateProduct = useCallback(
    (product: ProductSummary) => {
      duplicateProductMutation.mutate(product.id, {
        onSuccess: (copy) => {
          toast.success(
            t("toasts.duplicatedTitle"),
            t("toasts.duplicatedDescription", { name: copy.name }),
          );
          router.push(`/products/${encodeURIComponent(copy.id)}`);
        },
        onError: (err) => {
          toast.error(
            t("toasts.duplicateFailedTitle"),
            presentError(err, { operationKind: "write" }).description,
          );
        },
      });
    },
    [duplicateProductMutation, presentError, router, t, toast],
  );

  const handleConfirmBulkStatus = useCallback(() => {
    if (!pendingBulkStatus) return;
    bulkStatusMutation.mutate(
      {
        productIds: pendingBulkStatus.products.map((p) => p.id),
        status: pendingBulkStatus.status,
      },
      {
        onSuccess: (res) => {
          const isArchiving =
            pendingBulkStatus.status === ProductStatus.ARCHIVED;
          setPendingBulkStatus(null);
          selection.clearSelection();
          toast.success(
            isArchiving
              ? t("toasts.bulkArchivedTitle")
              : t("toasts.bulkRestoredTitle"),
            t("toasts.bulkStatusDescription", { count: res.updatedCount }),
          );
        },
      },
    );
  }, [bulkStatusMutation, pendingBulkStatus, selection, t, toast]);

  const handleExportSelectedCsv = useCallback(() => {
    if (isVariantsMode) {
      if (selectedVariants.length === 0) return;
      const csv = serializeCsv(selectedVariants, [
        { header: "Product", accessor: (v) => v.productName },
        { header: "Variant", accessor: (v) => v.name },
        { header: "SKU", accessor: (v) => v.sku },
        { header: "EAN", accessor: (v) => v.ean ?? "" },
        { header: "On Hand", accessor: (v) => v.totalOnHand },
        { header: "Reserved", accessor: (v) => v.totalReserved },
        { header: "Sellable", accessor: (v) => v.totalSellable },
        {
          header: "Planned Incoming",
          accessor: (v) => v.plannedIncomingQuantity,
        },
        { header: "Sold 30d", accessor: (v) => v.sold30d },
        { header: "Min Stock Alert", accessor: (v) => v.minStockAlert ?? "" },
        { header: "Nearest Expiry", accessor: (v) => v.nearestExpiresAt ?? "" },
      ]);
      downloadCsv("openbase-storage-variants.csv", csv);
      toast.success(
        t("toasts.exportedTitle"),
        t("toasts.exportedDescription", { count: selectedVariants.length }),
      );
      return;
    }

    if (selectedProducts.length === 0) return;
    const csv = serializeCsv(selectedProducts, [
      { header: "Product ID", accessor: (p) => p.id },
      { header: "Name", accessor: (p) => p.name },
      { header: "Status", accessor: (p) => p.status },
      { header: "Category", accessor: (p) => p.category },
      { header: "Variants Count", accessor: (p) => p.variants.length },
      {
        header: "SKUs",
        accessor: (p) => p.variants.map((v) => v.sku).join("; "),
      },
      {
        header: "On Hand",
        accessor: (p) => summarizeProductStock(p.variants).onHand,
      },
      {
        header: "Reserved",
        accessor: (p) => summarizeProductStock(p.variants).reserved,
      },
      {
        header: "Sellable",
        accessor: (p) => summarizeProductStock(p.variants).sellable,
      },
      {
        header: "Linked Channels",
        accessor: (p) =>
          (p.linkedIntegrations ?? []).map((c) => c.name).join("; "),
      },
    ]);
    downloadCsv("openbase-products.csv", csv);
    toast.success(
      t("toasts.exportedTitle"),
      t("toasts.exportedDescription", { count: selectedProducts.length }),
    );
  }, [isVariantsMode, selectedProducts, selectedVariants, t, toast]);

  const activeQuery = isVariantsMode ? variantsQuery : productsQuery;
  const activeError = activeQuery.error;
  const isForbiddenError =
    isApiProblemError(activeError) &&
    (activeError.status === 401 || activeError.status === 403);
  const selectedCount = isVariantsMode
    ? selectedVariants.length
    : selectedProducts.length;
  const loadedCount = isVariantsMode
    ? loadedVariants.length
    : loadedProducts.length;

  const selectedProductIdsForBulkEdit = isVariantsMode
    ? Array.from(new Set(selectedVariants.map((v) => v.productId)))
    : selectedProducts.map((p) => p.id);

  return (
    <div className={cn("space-y-6", selectedCount > 0 && "pb-20")}>
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        hideDescriptionOnMobile
        actions={
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{t("createButton")}</span>
          </Button>
        }
      />

      <ProductsToolbar
        filters={filters}
        marketplaceIntegrations={marketplaceIntegrations}
        viewMode={storageViewMode}
        onViewModeChange={setStorageViewMode}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

      {activeQuery.isPending ? (
        <DataTableSkeleton loadingLabel={t("pageTitle")} />
      ) : activeError ? (
        <ProblemAlert
          error={activeError}
          operationKind="read"
          showIcon
          className="rounded-xl p-4 text-sm"
          title={
            isForbiddenError ? t("errors.permissionDeniedTitle") : undefined
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void activeQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : loadedCount === 0 ? (
        <DataTableEmptyState
          icon={<Package aria-hidden="true" className="size-5" />}
          hasActiveFilters={activeFilterCount > 0}
          initialTitle={t("emptyTitle")}
          initialDescription={t("emptyDescription")}
          initialAction={
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{t("createButton")}</span>
            </Button>
          }
          onClearFilters={handleClearFilters}
        />
      ) : isVariantsMode ? (
        <div
          className={cn(
            variantsQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <StorageVariantsTable
            variants={loadedVariants}
            totalCount={totalCount}
            pageSize={pageSize}
            onPageSizeChange={(next) =>
              handleFilterChange({ pageSize: next }, "push")
            }
            rowSelection={selection.rowSelection}
            onRowSelectionChange={selection.onRowSelectionChange}
            hasNextPage={Boolean(variantsQuery.hasNextPage)}
            isFetchingNextPage={variantsQuery.isFetchingNextPage}
            onLoadMore={() => void variantsQuery.fetchNextPage()}
            expandedVariantId={expandedVariantId}
            onToggleExpand={handleToggleExpandVariant}
            onAdjustStock={(row: StorageVariantRow) =>
              setAdjustingStock({
                productId: row.productId,
                productName: row.productName,
                productImageUrl: row.productImageUrl,
                variant: row,
              })
            }
            onConnectOffer={(row: StorageVariantRow) =>
              setConnectingOffer({
                productId: row.productId,
                productName: row.productName,
                productImageUrl: row.productImageUrl,
                variant: row,
              })
            }
            onDuplicateVariant={
              canWriteInventory
                ? (row: StorageVariantRow) =>
                    setDuplicatingVariant({
                      productId: row.productId,
                      productName: row.productName,
                      productImageUrl: row.productImageUrl,
                      variant: row,
                      existingSkus: loadedVariants
                        .filter((item) => item.productId === row.productId)
                        .map((item) => item.sku),
                    })
                : undefined
            }
            onDeleteVariant={(row: StorageVariantRow) => {
              deleteVariantMutation.reset();
              setPendingDeleteVariant({
                productId: row.productId,
                productName: row.productName,
                productImageUrl: row.productImageUrl,
                variant: row,
              });
            }}
            renderExpandedRow={(row) => (
              <StorageVariantExpandedRow
                productId={row.productId}
                productName={row.productName}
                variant={row}
                onAdjustStock={() =>
                  setAdjustingStock({
                    productId: row.productId,
                    productName: row.productName,
                    productImageUrl: row.productImageUrl,
                    variant: row,
                  })
                }
                onConnectOffer={() =>
                  setConnectingOffer({
                    productId: row.productId,
                    productName: row.productName,
                    productImageUrl: row.productImageUrl,
                    variant: row,
                  })
                }
              />
            )}
          />
        </div>
      ) : (
        <div
          className={cn(
            productsQuery.isPlaceholderData && "opacity-60 transition-opacity",
          )}
        >
          <ProductsTable
            products={loadedProducts}
            totalCount={totalCount}
            pageSize={pageSize}
            onPageSizeChange={(next) =>
              handleFilterChange({ pageSize: next }, "push")
            }
            rowSelection={selection.rowSelection}
            onRowSelectionChange={selection.onRowSelectionChange}
            hasNextPage={Boolean(productsQuery.hasNextPage)}
            isFetchingNextPage={productsQuery.isFetchingNextPage}
            onLoadMore={() => void productsQuery.fetchNextPage()}
            expandedProductId={expandedProductId}
            onToggleExpand={handleToggleExpandProduct}
            onAddVariant={(product) => setAddingVariantForProduct(product)}
            onDuplicateProduct={handleDuplicateProduct}
            onToggleArchiveProduct={(product) => {
              bulkStatusMutation.reset();
              setPendingBulkStatus({
                status:
                  product.status === ProductStatus.ARCHIVED
                    ? ProductStatus.ACTIVE
                    : ProductStatus.ARCHIVED,
                products: [product],
              });
            }}
            onDeleteProduct={(product) => {
              deleteProductMutation.reset();
              setPendingDeleteProduct(product);
            }}
            renderExpandedRow={(product) => (
              <ProductExpandedRow
                product={product}
                onAddVariant={(p) => setAddingVariantForProduct(p)}
                onDeleteVariant={(p, v) => {
                  deleteVariantMutation.reset();
                  setPendingDeleteVariant({
                    productId: p.id,
                    productName: p.name,
                    productImageUrl: p.imageUrl,
                    variant: v,
                  });
                }}
                onAdjustStock={(p, v) =>
                  setAdjustingStock({
                    productId: p.id,
                    productName: p.name,
                    productImageUrl: p.imageUrl,
                    variant: v,
                  })
                }
                onConnectOffer={(p, v) =>
                  setConnectingOffer({
                    productId: p.id,
                    productName: p.name,
                    productImageUrl: p.imageUrl,
                    variant: v,
                  })
                }
                onDuplicateVariant={
                  canWriteInventory
                    ? (p, v, existingSkus) =>
                        setDuplicatingVariant({
                          productId: p.id,
                          productName: p.name,
                          productImageUrl: p.imageUrl,
                          variant: v,
                          existingSkus,
                        })
                    : undefined
                }
              />
            )}
          />
        </div>
      )}

      <DataTableBulkBar
        selectedCount={selectedCount}
        loadedCount={loadedCount}
        isPending={bulkStatusMutation.isPending}
        onClearSelection={selection.clearSelection}
        primaryActions={
          <>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={isPreparingBulkEdit}
              onClick={() => {
                if (isVariantsMode) {
                  const selectedVariantIds = selectedVariants.map((v) => v.id);
                  const extra =
                    selectedVariantIds.length > 0 &&
                    selectedVariantIds.length <= BULK_EDIT_DIRECT_URL_IDS_LIMIT
                      ? { variantIds: selectedVariantIds.join(",") }
                      : undefined;
                  void openBulkEdit(selectedProductIdsForBulkEdit, extra);
                } else {
                  void openBulkEdit(selectedProductIdsForBulkEdit);
                }
              }}
            >
              {isPreparingBulkEdit ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <TableProperties aria-hidden="true" className="size-3.5" />
              )}
              <span>{t("bulk.editSelected")}</span>
            </Button>
          </>
        }
        operationGroups={[
          {
            id: "catalog",
            label: t("bulk.groupCatalog"),
            items: [
              {
                id: "export-csv",
                label: tTable("exportSelectedCsv"),
                icon: <Download aria-hidden="true" className="size-4" />,
                onSelect: handleExportSelectedCsv,
              },
              ...(isVariantsMode
                ? []
                : [
                    {
                      id: "archive",
                      label: t("bulk.archiveSelected"),
                      icon: <Archive aria-hidden="true" className="size-4" />,
                      disabled: selectedActiveCount === 0,
                      disabledReason: t("bulk.noActiveSelected"),
                      onSelect: () => {
                        bulkStatusMutation.reset();
                        setPendingBulkStatus({
                          status: ProductStatus.ARCHIVED,
                          products: selectedProducts,
                        });
                      },
                    },
                    {
                      id: "restore",
                      label: t("bulk.restoreSelected"),
                      icon: (
                        <ArchiveRestore aria-hidden="true" className="size-4" />
                      ),
                      disabled: selectedArchivedCount === 0,
                      disabledReason: t("bulk.noArchivedSelected"),
                      onSelect: () => {
                        bulkStatusMutation.reset();
                        setPendingBulkStatus({
                          status: ProductStatus.ACTIVE,
                          products: selectedProducts,
                        });
                      },
                    },
                  ]),
            ],
          },
        ]}
      />

      <ProductFormDialog open={createOpen} onOpenChange={setCreateOpen} />

      <VariantFormDialog
        open={Boolean(duplicatingVariant ?? addingVariantForProduct)}
        productId={
          duplicatingVariant?.productId ?? addingVariantForProduct?.id ?? ""
        }
        productName={
          duplicatingVariant?.productName ?? addingVariantForProduct?.name ?? ""
        }
        productImageUrl={
          duplicatingVariant?.productImageUrl ??
          addingVariantForProduct?.imageUrl
        }
        duplicateSource={duplicatingVariant?.variant ?? null}
        existingSkus={
          duplicatingVariant?.existingSkus ??
          addingVariantForProduct?.variants.map((v) => v.sku) ??
          []
        }
        onOpenChange={(open) => {
          if (!open) {
            setDuplicatingVariant(null);
            setAddingVariantForProduct(null);
          }
        }}
      />

      <VariantStockAdjustmentDialog
        productId={adjustingStock?.productId ?? ""}
        productName={adjustingStock?.productName ?? ""}
        variant={adjustingStock?.variant ?? null}
        onClose={() => setAdjustingStock(null)}
      />

      <VariantOfferPickerDialog
        open={Boolean(connectingOffer)}
        productId={connectingOffer?.productId ?? ""}
        productName={connectingOffer?.productName ?? ""}
        productImageUrl={connectingOffer?.productImageUrl}
        variant={connectingOffer?.variant ?? null}
        marketplaceIntegrations={marketplaceIntegrations}
        onOpenChange={(open) => {
          if (!open) setConnectingOffer(null);
        }}
      />

      <DeleteVariantConfirmDialog
        variant={pendingDeleteVariant?.variant ?? null}
        isPending={deleteVariantMutation.isPending}
        error={deleteVariantMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteVariant(null);
        }}
        onConfirm={handleConfirmDeleteVariant}
      />

      <DeleteProductConfirmDialog
        product={pendingDeleteProduct}
        isPending={deleteProductMutation.isPending}
        error={deleteProductMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteProduct(null);
        }}
        onConfirm={handleConfirmDeleteProduct}
      />

      <ConfirmActionDialog
        open={Boolean(pendingBulkStatus)}
        tone="default"
        title={
          pendingBulkStatus?.status === ProductStatus.ARCHIVED
            ? t("bulkConfirm.archiveTitle", {
                count: pendingBulkStatus.products.length,
              })
            : t("bulkConfirm.restoreTitle", {
                count: pendingBulkStatus?.products.length ?? 0,
              })
        }
        description={
          pendingBulkStatus?.status === ProductStatus.ARCHIVED
            ? t("bulkConfirm.archiveDescription", {
                count: pendingBulkStatus.products.length,
              })
            : t("bulkConfirm.restoreDescription", {
                count: pendingBulkStatus?.products.length ?? 0,
              })
        }
        confirmLabel={
          pendingBulkStatus?.status === ProductStatus.ARCHIVED
            ? t("bulk.archiveSelected")
            : t("bulk.restoreSelected")
        }
        pendingLabel={t("bulkConfirm.pending")}
        errorTitle={t("bulkConfirm.errorTitle")}
        isPending={bulkStatusMutation.isPending}
        error={bulkStatusMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingBulkStatus(null);
        }}
        onConfirm={handleConfirmBulkStatus}
      />
    </div>
  );
}
