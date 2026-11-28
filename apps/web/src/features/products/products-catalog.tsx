"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ProductStatus,
  type InventoryLevel,
  type ProductSummary,
} from "@openbase/contracts";
import {
  Archive,
  ArchiveRestore,
  Download,
  Package,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTableBulkBar,
  DataTableEmptyState,
  DataTableSkeleton,
  useEntitySelection,
} from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { StockAdjustmentDialog } from "@/features/inventory/stock-adjustment-dialog";
import { useWarehouses } from "@/features/inventory/use-inventory-queries";
import { listInventoryLevels } from "@/lib/api";
import { isApiProblemError } from "@/lib/api/errors";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import {
buildProductsUrl,
  countActiveProductFilters,
  parseProductsSearchParams,
  serializeProductFiltersKey,
  type ProductsUrlPatch,
} from "./filters";
import { ImportOffersDialog } from "./import-offers-dialog";
import { ProductDetailSheet } from "./product-detail-sheet";
import { ProductFormDialog } from "./product-form-dialog";
import { ProductsTable } from "./products-table";
import { ProductsToolbar } from "./products-toolbar";
import {
useBulkUpdateProductStatusMutation,
  useDeleteProductMutation,
  useDuplicateProductMutation,
  useInfiniteProducts,
} from "./use-products-queries";

type PendingBulkStatus = {
  readonly status: ProductStatus;
  readonly products: readonly ProductSummary[];
};

export function ProductsCatalog() {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/products";
  const searchParams = useSearchParams();

  const { filters, productId } = useMemo(
      () => parseProductsSearchParams(searchParams),
      [searchParams],
    );
  const filtersKey = useMemo(
      () => serializeProductFiltersKey(filters),
      [filters],
    );
  const activeFilterCount = useMemo(
    () => countActiveProductFilters(filters),
    [filters],
  );

  const selection = useEntitySelection(filtersKey);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [adjustingLevel, setAdjustingLevel] = useState<InventoryLevel | null>(
    null,
  );
  const [pendingDelete, setPendingDelete] = useState<ProductSummary | null>(
    null,
  );
  const [pendingBulkStatus, setPendingBulkStatus] =
    useState<PendingBulkStatus | null>(null);

  const productsQuery = useInfiniteProducts(filters);
  const warehousesQuery = useWarehouses();
  const integrationsQuery = useIntegrationsListQuery();

  const duplicateMutation = useDuplicateProductMutation();
  const deleteMutation = useDeleteProductMutation();
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();

  const loadedProducts = useMemo(
    () => productsQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [productsQuery.data],
  );
  const warehouses = useMemo(
    () => warehousesQuery.data?.data ?? [],
    [warehousesQuery.data],
  );
  const marketplaceIntegrations = useMemo(
    () =>
      (integrationsQuery.data?.data ?? []).filter(
        (i) => i.type === "MARKETPLACE",
      ),
    [integrationsQuery.data],
  );

  const selectedProducts = useMemo(
    () => loadedProducts.filter((p) => Boolean(selection.rowSelection[p.id])),
    [loadedProducts, selection.rowSelection],
  );
  const selectedActiveCount = useMemo(
    () =>
      selectedProducts.filter((p) => p.status === ProductStatus.ACTIVE).length,
    [selectedProducts],
  );
  const selectedArchivedCount = useMemo(
    () =>
      selectedProducts.filter((p) => p.status === ProductStatus.ARCHIVED)
        .length,
    [selectedProducts],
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
          warehouseId: null,
          integrationId: null,
          search: null,
    });
          router.push(nextUrl, {scroll: false });
  }, [pathname, router, searchParams]);

        const handleOpenProduct = useCallback(
    (targetProductId: string) => {
      const nextUrl = buildProductsUrl(pathname, searchParams, {
          productId: targetProductId,
      });
        router.push(nextUrl, {scroll: false });
    },
        [pathname, router, searchParams],
        );

  const handleCloseProduct = useCallback(() => {
    const nextUrl = buildProductsUrl(pathname, searchParams, {
        productId: null,
    });
      router.replace(nextUrl, {scroll: false });
  }, [pathname, router, searchParams]);

          const handleAdjustStock= useCallback(
            async (product: ProductSummary) => {
              const primary = product.variants[0];
              if (!primary) return;

              try {
                const res = await listInventoryLevels({
                  variantId: primary.id,
                  warehouseId: filters.warehouseId,
                  limit: 1,
                });
                const level = res.data[0];
                if (!level) {
                  toast.warning(
                    t("toasts.noWarehouseLevelTitle"),
                    t("toasts.noWarehouseLevelDescription"),
                  );
                  return;
                }
                setAdjustingLevel(level);
              } catch (err) {
                const message = isApiProblemError(err)
                  ? (err.detail ?? err.title)
                  : err instanceof Error
                    ? err.message
                    : "";
                toast.error(t("toasts.stockLoadFailedTitle"), message);
              }
            },
            [filters.warehouseId, t, toast],
          );

      const handleDuplicate = useCallback(
    (product: ProductSummary) => {
        duplicateMutation.mutate(product.id, {
          onSuccess: (copy) => {
            toast.success(
              t("toasts.duplicatedTitle"),
              t("toasts.duplicatedDescription", { name: copy.name }),
            );
          },
          onError: (err) => {
            toast.error(
              t("toasts.duplicateFailedTitle"),
              isApiProblemError(err) ? (err.detail ?? err.title) : err.message,
            );
          },
        });
    },
      [duplicateMutation, t, toast],
      );

      const handleToggleArchive = useCallback(
    (product: ProductSummary) => {
      const nextStatus =
      product.status === ProductStatus.ARCHIVED
      ? ProductStatus.ACTIVE
      : ProductStatus.ARCHIVED;

      bulkStatusMutation.mutate(
      {productIds: [product.id], status: nextStatus },
      {
        onSuccess: () => {
        toast.success(
          nextStatus === ProductStatus.ARCHIVED
            ? t("toasts.archivedSingleTitle")
            : t("toasts.restoredSingleTitle"),
        );
          },
          onError: (err) => {
        toast.error(
          t("toasts.statusUpdateFailedTitle"),
          isApiProblemError(err) ? (err.detail ?? err.title) : err.message,
        );
          },
        },
      );
    },
      [bulkStatusMutation, t, toast],
      );

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDelete) return;
      deleteMutation.mutate(pendingDelete.id, {
        onSuccess: () => {
        setPendingDelete(null);
      toast.success(t("toasts.deletedTitle"));
      },
    });
  }, [deleteMutation, pendingDelete, t, toast]);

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
      t("toasts.bulkStatusDescription", {count: res.updatedCount }),
      );
        },
      },
      );
  }, [bulkStatusMutation, pendingBulkStatus, selection, t, toast]);

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedProducts.length === 0) return;
      const csv = serializeCsv(selectedProducts, [
      {header: "Product ID", accessor: (p) => p.id },
      {header: "Name", accessor: (p) => p.name },
      {header: "Status", accessor: (p) => p.status },
      {header: "Category", accessor: (p) => p.category },
      {header: "Primary SKU", accessor: (p) => p.variants[0]?.sku ?? "" },
      {header: "Primary EAN", accessor: (p) => p.variants[0]?.ean ?? "" },
      {
        header: "Price Gross",
        accessor: (p) => p.variants[0]?.priceGross ?? "",
      },
      {header: "Currency", accessor: (p) => p.variants[0]?.currency ?? "" },
      {
        header: "On Hand",
        accessor: (p) => p.variants.reduce((sum, v) => sum + v.totalOnHand, 0),
      },
      {
        header: "Reserved",
        accessor: (p) =>
          p.variants.reduce((sum, v) => sum + v.totalReserved, 0),
      },
      {
        header: "Sellable",
        accessor: (p) =>
          p.variants.reduce((sum, v) => sum + v.totalSellable, 0),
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
      t("toasts.exportedDescription", {count: selectedProducts.length }),
      );
  }, [selectedProducts, t, toast]);

      const activeError = productsQuery.error;
      const isForbiddenError =
      isApiProblemError(activeError) &&
      (activeError.status === 401 || activeError.status === 403);

      return (
      <div className={cn("space-y-4", selection.selectedCount > 0 && "pb-20")}>
        <ProductsToolbar
          filters={filters}
          warehouses={warehouses}
          marketplaceIntegrations={marketplaceIntegrations}
          onFilterChange={handleFilterChange}
          onClearFilters={handleClearFilters}
          onOpenImport={() => setImportOpen(true)}
          onOpenCreate={() => setCreateOpen(true)}
        />

        {productsQuery.isPending ? (
          <DataTableSkeleton loadingLabel={t("pageTitle")} />
        ) : activeError ? (
          <ProblemAlert
            error={activeError}
            showIcon
            className="rounded-xl p-4 text-sm"
            title={
              isForbiddenError
                ? t("errors.permissionDeniedTitle")
                : isApiProblemError(activeError)
                  ? activeError.title
                  : t("errors.loadFailedTitle")
            }
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void productsQuery.refetch()}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>{tCommon("retry")}</span>
              </Button>
            }
          />
      ) : loadedProducts.length === 0 ? (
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
        ) : (
                  <ProductsTable
                    products={loadedProducts}
                    rowSelection={selection.rowSelection}
                    onRowSelectionChange={selection.onRowSelectionChange}
                    hasNextPage={Boolean(productsQuery.hasNextPage)}
                    isFetchingNextPage={productsQuery.isFetchingNextPage}
                    onLoadMore={() => void productsQuery.fetchNextPage()}
                    onOpenProduct={handleOpenProduct}
                    onAdjustStock={(product) => void handleAdjustStock(product)}
                    onDuplicateProduct={handleDuplicate}
                    onToggleArchive={handleToggleArchive}
                    onRequestDelete={(product) => {
                      deleteMutation.reset();
                      setPendingDelete(product);
                    }}
                  />
      )}

            <DataTableBulkBar
              selectedCount={selectedProducts.length}
              loadedCount={loadedProducts.length}
              isPending={bulkStatusMutation.isPending}
              onClearSelection={selection.clearSelection}
              primaryActions={
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={selectedActiveCount === 0}
                    onClick={() => {
                      bulkStatusMutation.reset();
                      setPendingBulkStatus({
                        status: ProductStatus.ARCHIVED,
                        products: selectedProducts,
                      });
                    }}
                  >
                    <Archive aria-hidden="true" className="size-3.5" />
                    <span>{t("bulk.archiveSelected")}</span>
                  </Button>

                      {selectedArchivedCount > 0 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            bulkStatusMutation.reset();
                            setPendingBulkStatus({
                              status: ProductStatus.ACTIVE,
                              products: selectedProducts,
                            });
                          }}
                        >
                          <ArchiveRestore aria-hidden="true" className="size-3.5" />
                          <span>{t("bulk.restoreSelected")}</span>
                        </Button>
            ) : null}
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
                    icon: <ArchiveRestore aria-hidden="true" className="size-4" />,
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
                ],
              },
            ]}
      />

            <ProductFormDialog open={createOpen} onOpenChange={setCreateOpen} />
            <ImportOffersDialog open={importOpen} onOpenChange={setImportOpen} />
      <ProductDetailSheet productId={productId} onClose={handleCloseProduct} />
            <StockAdjustmentDialog
              level={adjustingLevel}
              onClose={() => setAdjustingLevel(null)}
            />

            <ConfirmActionDialog
              open={Boolean(pendingDelete)}
              title={t("deleteConfirm.title")}
              description={t("deleteConfirm.description", {
                name: pendingDelete?.name ?? "",
              })}
              confirmLabel={t("deleteConfirm.confirm")}
              pendingLabel={t("deleteConfirm.pending")}
              errorTitle={t("deleteConfirm.errorTitle")}
              isPending={deleteMutation.isPending}
              error={deleteMutation.error}
              onOpenChange={(open) => {
                if (!open) setPendingDelete(null);
              }}
              onConfirm={handleConfirmDelete}
            />

            <ConfirmActionDialog
              open={Boolean(pendingBulkStatus)}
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
