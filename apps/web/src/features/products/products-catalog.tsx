"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ProductStatus,
  ProductVariantKind,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Download,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  TableProperties,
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
import { useAuth } from "@/components/layout/auth-context";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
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
import { summarizeProductStock } from "./price-summary";
import { ProductExpandedRow } from "./product-expanded-row";
import { ProductFormDialog } from "./product-form-dialog";
import { ProductsTable } from "./products-table";
import { ProductsToolbar } from "./products-toolbar";
import {
  useBulkUpdateProductStatusMutation,
  useDeleteVariantMutation,
  useInfiniteProducts,
} from "./use-products-queries";
import { VariantFormDialog } from "./variant-form-dialog";
import { VariantOfferPickerDialog } from "./variant-offer-picker-dialog";
import { VariantStockAdjustmentDialog } from "./variant-stock-adjustment-dialog";

type PendingBulkStatus = {
  readonly status: ProductStatus;
  readonly products: readonly ProductSummary[];
};

type ActiveVariantForm = {
  readonly product: ProductSummary;
  readonly variant: ProductVariant | null;
};

type ActiveVariantAction = {
  readonly product: ProductSummary;
  readonly variant: ProductVariant;
};

export function ProductsCatalog() {
  const t = useTranslations("products");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const { user } = useAuth();
  const canWriteInventory = Boolean(user?.scopes.includes("inventory:write"));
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
  const [expandedProductId, setExpandedProductId] = useState<string | null>(
    () => productId ?? null,
  );
  const [activeVariantForm, setActiveVariantForm] =
    useState<ActiveVariantForm | null>(null);
  const [adjustingStock, setAdjustingStock] =
    useState<ActiveVariantAction | null>(null);
  const [connectingOffer, setConnectingOffer] =
    useState<ActiveVariantAction | null>(null);
  const [pendingDeleteVariant, setPendingDeleteVariant] =
    useState<ActiveVariantAction | null>(null);
  const [pendingBulkStatus, setPendingBulkStatus] =
    useState<PendingBulkStatus | null>(null);

  const productsQuery = useInfiniteProducts({
    ...filters,
    kind: ProductVariantKind.STANDARD,
  });
  const integrationsQuery = useIntegrationsListQuery();
  const bulkStatusMutation = useBulkUpdateProductStatusMutation();
  const deleteVariantMutation = useDeleteVariantMutation(
    pendingDeleteVariant?.product.id ?? "",
  );

  const loadedProducts = useMemo(
    () =>
      (productsQuery.data?.pages.flatMap((p) => p.data) ?? [])
        .map((product) => ({
          ...product,
          variants: product.variants.filter(
            (v) => v.kind !== ProductVariantKind.BUNDLE,
          ),
        }))
        .filter((product) => product.variants.length > 0),
    [productsQuery.data],
  );
  const catalogSummary = productsQuery.data?.pages[0]?.summary;
  const nearExpiryProductsCount = catalogSummary?.nearExpiryProductsCount ?? 0;
  const nearExpiryVariantsCount = catalogSummary?.nearExpiryVariantsCount ?? 0;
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
      nearExpiryOnly: null,
      integrationId: null,
      search: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleToggleExpand = useCallback((targetProductId: string) => {
    setExpandedProductId((prev) =>
      prev === targetProductId ? null : targetProductId,
    );
  }, []);

  const handleConfirmDeleteVariant = useCallback(() => {
    if (!pendingDeleteVariant) return;
    deleteVariantMutation.mutate(pendingDeleteVariant.variant.id, {
      onSuccess: () => {
        setPendingDeleteVariant(null);
        toast.success(t("toasts.variantDeletedTitle"));
      },
    });
  }, [deleteVariantMutation, pendingDeleteVariant, t, toast]);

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
  }, [selectedProducts, t, toast]);

  const activeError = productsQuery.error;
  const isForbiddenError =
    isApiProblemError(activeError) &&
    (activeError.status === 401 || activeError.status === 403);

  return (
    <div className={cn("space-y-4", selection.selectedCount > 0 && "pb-20")}>
      {nearExpiryProductsCount > 0 ? (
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
                {t("expiry.catalogAlertTitle")}
              </div>
              <p className="text-xs opacity-90">
                {t("expiry.catalogAlertDescription", {
                  productsCount: nearExpiryProductsCount,
                  variantsCount: nearExpiryVariantsCount,
                })}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant={filters.nearExpiryOnly ? "secondary" : "outline"}
            onClick={() =>
              handleFilterChange(
                { nearExpiryOnly: filters.nearExpiryOnly ? null : true },
                "push",
              )
            }
          >
            {filters.nearExpiryOnly
              ? t("expiry.catalogAlertClearFilter")
              : t("expiry.catalogAlertApplyFilter")}
          </Button>
        </div>
      ) : null}

      <ProductsToolbar
        filters={filters}
        marketplaceIntegrations={marketplaceIntegrations}
        nearExpiryProductsCount={nearExpiryProductsCount}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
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
          expandedProductId={expandedProductId}
          onToggleExpand={handleToggleExpand}
          renderExpandedRow={(product) => (
            <ProductExpandedRow
              product={product}
              onEditVariant={(p, v) =>
                setActiveVariantForm({ product: p, variant: v })
              }
              onDeleteVariant={(p, v) => {
                deleteVariantMutation.reset();
                setPendingDeleteVariant({ product: p, variant: v });
              }}
              onAdjustStock={(p, v) =>
                setAdjustingStock({ product: p, variant: v })
              }
              onConnectOffer={(p, v) =>
                setConnectingOffer({ product: p, variant: v })
              }
            />
          )}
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
              size="sm"
              variant="default"
              nativeButton={false}
              render={
                <Link
                  href={`/products/bulk-edit?ids=${encodeURIComponent(
                    selectedProducts.map((p) => p.id).join(","),
                  )}`}
                />
              }
            >
              <TableProperties aria-hidden="true" className="size-3.5" />
              <span>{t("bulk.editSelected")}</span>
            </Button>

            {(() => {
              if (!canWriteInventory || selectedActiveCount === 0) {
                return null;
              }
              const activeProductIds = Array.from(
                new Set(
                  selectedProducts
                    .filter((p) => p.status === ProductStatus.ACTIVE)
                    .map((p) => p.id),
                ),
              );
              if (activeProductIds.length > 100) {
                return (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled
                    title={t("bulk.receiveDeliveryLimit", { max: 100 })}
                  >
                    <PackagePlus aria-hidden="true" className="size-3.5" />
                    <span>{t("bulk.receiveDelivery")}</span>
                  </Button>
                );
              }
              return (
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <Link
                      href={`/deliveries/new?productIds=${encodeURIComponent(
                        activeProductIds.join(","),
                      )}`}
                    />
                  }
                >
                  <PackagePlus aria-hidden="true" className="size-3.5" />
                  <span>{t("bulk.receiveDelivery")}</span>
                </Button>
              );
            })()}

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

      {activeVariantForm ? (
        <VariantFormDialog
          open={Boolean(activeVariantForm)}
          productId={activeVariantForm.product.id}
          productName={activeVariantForm.product.name}
          productImageUrl={activeVariantForm.product.imageUrl}
          variant={activeVariantForm.variant}
          onOpenChange={(open) => {
            if (!open) setActiveVariantForm(null);
          }}
        />
      ) : null}

      <VariantStockAdjustmentDialog
        productId={adjustingStock?.product.id ?? ""}
        productName={adjustingStock?.product.name ?? ""}
        variant={adjustingStock?.variant ?? null}
        onClose={() => setAdjustingStock(null)}
      />

      <VariantOfferPickerDialog
        open={Boolean(connectingOffer)}
        productId={connectingOffer?.product.id ?? ""}
        productName={connectingOffer?.product.name ?? ""}
        productImageUrl={connectingOffer?.product.imageUrl}
        variant={connectingOffer?.variant ?? null}
        marketplaceIntegrations={marketplaceIntegrations}
        onOpenChange={(open) => {
          if (!open) setConnectingOffer(null);
        }}
      />

      <ConfirmActionDialog
        open={Boolean(pendingDeleteVariant)}
        title={t("deleteVariantConfirm.title")}
        description={t("deleteVariantConfirm.description", {
          name: pendingDeleteVariant?.variant.name ?? "",
          sku: pendingDeleteVariant?.variant.sku ?? "",
        })}
        confirmLabel={t("deleteVariantConfirm.confirm")}
        pendingLabel={t("deleteVariantConfirm.pending")}
        errorTitle={t("deleteVariantConfirm.errorTitle")}
        isPending={deleteVariantMutation.isPending}
        error={deleteVariantMutation.error}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteVariant(null);
        }}
        onConfirm={handleConfirmDeleteVariant}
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
