"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { InventoryLevel } from "@openbase/contracts";
import {
  ArrowDown,
  ArrowUp,
  Download,
  RefreshCw,
  SlidersHorizontal,
  Warehouse,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  DataTableBulkBar,
  DataTableEmptyState,
  DataTableSkeleton,
  useEntitySelection,
} from "@/components/data-table";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { isApiProblemError } from "@/lib/api/errors";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { BulkStockDialog, type BulkStockMode } from "./bulk-stock-dialog";
import {
  buildInventoryUrl,
  countActiveInventoryFilters,
  parseInventorySearchParams,
  serializeInventoryFiltersKey,
  type InventoryUrlPatch,
} from "./filters";
import { InventoryLevelsTable } from "./inventory-levels-table";
import { InventoryMovementsTable } from "./inventory-movements-table";
import { InventoryToolbar } from "./inventory-toolbar";
import { StockAdjustmentDialog } from "./stock-adjustment-dialog";
import {
  useInfiniteInventoryLevels,
  useInfiniteInventoryMovements,
  useWarehouses,
} from "./use-inventory-queries";
import { WarehouseDetailSheet } from "./warehouse-detail-sheet";

export function InventoryWorkspace() {
  const t = useTranslations("inventory");
  const tTable = useTranslations("dataTable");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? "/inventory";
  const searchParams = useSearchParams();

  const filters = useMemo(
    () => parseInventorySearchParams(searchParams),
    [searchParams],
  );
  const filtersKey = useMemo(
    () => serializeInventoryFiltersKey(filters),
    [filters],
  );
  const activeFilterCount = useMemo(
    () => countActiveInventoryFilters(filters),
    [filters],
  );

  const selection = useEntitySelection(filtersKey);
  const [adjustingLevel, setAdjustingLevel] = useState<InventoryLevel | null>(
    null,
  );
  const [bulkMode, setBulkMode] = useState<BulkStockMode | null>(null);
  const [warehousesSheet, setWarehousesSheet] = useState<{
    readonly open: boolean;
    readonly focusedId: string | null;
  }>({ open: false, focusedId: null });

  const warehousesQuery = useWarehouses();
  const levelsQuery = useInfiniteInventoryLevels({
    warehouseId: filters.warehouseId,
    variantId: filters.variantId,
    search: filters.search,
    hasLowStock: filters.hasLowStock,
    hasShortage: filters.hasShortage,
  });
  const movementsQuery = useInfiniteInventoryMovements({
    warehouseId: filters.warehouseId,
    variantId: filters.variantId,
    type: filters.movementType,
  });

  const warehouseList = useMemo(
    () => warehousesQuery.data?.data ?? [],
    [warehousesQuery.data],
  );
  const loadedLevels = useMemo(
    () => levelsQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [levelsQuery.data],
  );
  const loadedMovements = useMemo(
    () => movementsQuery.data?.pages.flatMap((p) => p.data) ?? [],
    [movementsQuery.data],
  );

  const selectedLevels = useMemo(
    () => loadedLevels.filter((lvl) => Boolean(selection.rowSelection[lvl.id])),
    [loadedLevels, selection.rowSelection],
  );

  const handleFilterChange = useCallback(
    (patch: InventoryUrlPatch, mode: "push" | "replace") => {
      const nextUrl = buildInventoryUrl(pathname, searchParams, patch);
      if (mode === "push") {
        router.push(nextUrl, { scroll: false });
      } else {
        router.replace(nextUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams],
  );

  const handleClearFilters = useCallback(() => {
    const nextUrl = buildInventoryUrl(pathname, searchParams, {
      warehouseId: null,
      variantId: null,
      search: null,
      hasLowStock: null,
      hasShortage: null,
      movementType: null,
    });
    router.push(nextUrl, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleExportSelectedCsv = useCallback(() => {
    if (selectedLevels.length === 0) return;
    const csv = serializeCsv(selectedLevels, [
      { header: "SKU", accessor: (l) => l.sku },
      { header: "EAN", accessor: (l) => l.ean },
      { header: "Product", accessor: (l) => l.productName },
      { header: "Variant", accessor: (l) => l.variantName },
      { header: "Warehouse", accessor: (l) => l.warehouseCode },
      { header: "On Hand", accessor: (l) => l.onHand },
      { header: "Reserved", accessor: (l) => l.reserved },
      { header: "Unreserved", accessor: (l) => l.unreserved },
      { header: "Safety Stock", accessor: (l) => l.safetyStock },
      { header: "Sellable", accessor: (l) => l.sellable },
      { header: "Stock Version", accessor: (l) => l.stockVersion },
    ]);
    downloadCsv("openbase-inventory-levels.csv", csv);
    toast.success(
      t("toasts.exportedTitle"),
      t("toasts.exportedDescription", { count: selectedLevels.length }),
    );
  }, [selectedLevels, t, toast]);

  const activeQuery = filters.tab === "levels" ? levelsQuery : movementsQuery;
  const activeError = activeQuery.error;
  const isForbiddenError =
    isApiProblemError(activeError) &&
    (activeError.status === 401 || activeError.status === 403);

  return (
    <div
      className={cn(
        "space-y-4",
        filters.tab === "levels" && selection.selectedCount > 0 && "pb-20",
      )}
    >
      <InventoryToolbar
        filters={filters}
        warehouses={warehouseList}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
        onOpenWarehouses={() =>
          setWarehousesSheet({ open: true, focusedId: null })
        }
      />

      {activeQuery.isPending ? (
        <DataTableSkeleton
          loadingLabel={
            filters.tab === "levels" ? t("levelsTab") : t("movementsTab")
          }
        />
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
              onClick={() => void activeQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>{tCommon("retry")}</span>
            </Button>
          }
        />
      ) : filters.tab === "levels" ? (
        loadedLevels.length === 0 ? (
          <DataTableEmptyState
            icon={<Warehouse aria-hidden="true" className="size-5" />}
            hasActiveFilters={activeFilterCount > 0}
            initialTitle={t("emptyTitle")}
            initialDescription={t("emptyDescription")}
            onClearFilters={handleClearFilters}
          />
        ) : (
          <InventoryLevelsTable
            levels={loadedLevels}
            rowSelection={selection.rowSelection}
            onRowSelectionChange={selection.onRowSelectionChange}
            hasNextPage={Boolean(levelsQuery.hasNextPage)}
            isFetchingNextPage={levelsQuery.isFetchingNextPage}
            onLoadMore={() => void levelsQuery.fetchNextPage()}
            onAdjustStock={setAdjustingLevel}
            onViewMovementHistory={(lvl) =>
              handleFilterChange(
                {
                  tab: "movements",
                  variantId: lvl.variantId,
                  warehouseId: lvl.warehouseId,
                },
                "push",
              )
            }
            onViewWarehouse={(whId) =>
              setWarehousesSheet({ open: true, focusedId: whId })
            }
          />
        )
      ) : loadedMovements.length === 0 ? (
        <DataTableEmptyState
          icon={<Warehouse aria-hidden="true" className="size-5" />}
          hasActiveFilters={activeFilterCount > 0}
          initialTitle={t("emptyMovementsTitle")}
          initialDescription={t("emptyMovementsDescription")}
          onClearFilters={handleClearFilters}
        />
      ) : (
        <InventoryMovementsTable
          movements={loadedMovements}
          hasNextPage={Boolean(movementsQuery.hasNextPage)}
          isFetchingNextPage={movementsQuery.isFetchingNextPage}
          onLoadMore={() => void movementsQuery.fetchNextPage()}
        />
      )}

      {filters.tab === "levels" ? (
        <DataTableBulkBar
          selectedCount={selectedLevels.length}
          loadedCount={loadedLevels.length}
          onClearSelection={selection.clearSelection}
          primaryActions={
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => setBulkMode("INCREASE")}
              >
                <ArrowUp aria-hidden="true" className="size-3.5" />
                <span>{t("bulk.increaseStock")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setBulkMode("DECREASE")}
              >
                <ArrowDown aria-hidden="true" className="size-3.5" />
                <span>{t("bulk.decreaseStock")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setBulkMode("SET")}
              >
                <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                <span>{t("bulk.setStock")}</span>
              </Button>
            </>
          }
          operationGroups={[
            {
              id: "inventory",
              label: t("bulk.groupInventory"),
              items: [
                {
                  id: "export-csv",
                  label: tTable("exportSelectedCsv"),
                  icon: <Download aria-hidden="true" className="size-4" />,
                  onSelect: handleExportSelectedCsv,
                },
              ],
            },
          ]}
        />
      ) : null}

      <StockAdjustmentDialog
        level={adjustingLevel}
        onClose={() => setAdjustingLevel(null)}
      />

      {bulkMode ? (
        <BulkStockDialog
          open={Boolean(bulkMode)}
          mode={bulkMode}
          levels={selectedLevels}
          onOpenChange={(open) => {
            if (!open) setBulkMode(null);
          }}
          onCompleted={(res) => {
            toast.info(
              t("toasts.bulkCompletedTitle"),
              t("toasts.bulkCompletedDescription", {
                applied: res.appliedCount,
                conflicts: res.conflictCount,
                errors: res.errorCount,
              }),
            );
            if (res.conflictCount === 0 && res.errorCount === 0) {
              selection.clearSelection();
            }
          }}
        />
      ) : null}

      <WarehouseDetailSheet
        open={warehousesSheet.open}
        focusedWarehouseId={warehousesSheet.focusedId}
        onClose={() => setWarehousesSheet({ open: false, focusedId: null })}
      />
    </div>
  );
}
