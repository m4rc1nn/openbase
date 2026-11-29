"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Save,
  Warehouse,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  BulkEditProductLatestValues,
  BulkEditProductPreviewRow,
  BulkEditProductRowInput,
  BulkEditProductRowResult,
  BulkEditProductsResponse,
} from "@openbase/contracts";
import { DataTableSkeleton } from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EmptyState } from "@/components/openbase/empty-state";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapProductStatusTone,
} from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isApiProblemError } from "@/lib/api/errors";
import { bulkEditProducts, previewBulkEditProducts } from "@/lib/api/products";
import { listWarehouses } from "@/lib/api/warehouses";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

interface EditableRowDraft {
  readonly sku: string;
  readonly ean: string;
  readonly priceGross: string;
  readonly currency: string;
  readonly stockQuantity: string;
}

type SkuValidationKey = "skuInvalid";
type PriceValidationKey = "priceInvalid";
type CurrencyValidationKey = "currencyInvalid";
type StockValidationKey = "stockInvalid";

interface RowValidationErrors {
  readonly sku?: SkuValidationKey;
  readonly priceGross?: PriceValidationKey;
  readonly currency?: CurrencyValidationKey;
  readonly stockQuantity?: StockValidationKey;
}

function omitKey<T>(
  record: Record<string, T>,
  keyToRemove: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== keyToRemove),
  );
}

function rowToDraft(row: BulkEditProductPreviewRow): EditableRowDraft {
  return {
    sku: row.sku,
    ean: row.ean ?? "",
    priceGross: row.priceGross,
    currency: row.currency,
    stockQuantity:
      row.stockOnHand !== null && row.stockOnHand !== undefined
        ? String(row.stockOnHand)
        : "",
  };
}

function validateDraft(
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
  canEditCatalog: boolean,
  canEditStock: boolean,
): RowValidationErrors {
  const errors: {
    sku?: SkuValidationKey;
    priceGross?: PriceValidationKey;
    currency?: CurrencyValidationKey;
    stockQuantity?: StockValidationKey;
  } = {};

  if (canEditCatalog) {
    if (draft.sku.trim().length === 0 || draft.sku.trim().length > 128) {
      errors.sku = "skuInvalid";
    }
    const parsedPrice = Number(draft.priceGross);
    if (
      draft.priceGross.trim().length === 0 ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0
    ) {
      errors.priceGross = "priceInvalid";
    }
    if (!/^[A-Za-z]{3}$/.test(draft.currency.trim())) {
      errors.currency = "currencyInvalid";
    }
  }

  if (canEditStock && baseline.stockOnHand !== null) {
    const trimmedStock = draft.stockQuantity.trim();
    const parsedStock = Number(trimmedStock);
    if (
      trimmedStock.length === 0 ||
      !Number.isInteger(parsedStock) ||
      parsedStock < 0
    ) {
      errors.stockQuantity = "stockInvalid";
    }
  }

  return errors;
}

function isFieldDirty(
  field: keyof EditableRowDraft,
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
): boolean {
  const baseDraft = rowToDraft(baseline);
  if (field === "priceGross") {
    const a = Number(draft.priceGross);
    const b = Number(baseDraft.priceGross);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.abs(a - b) > 0.0001;
    }
  }
  return draft[field].trim() !== baseDraft[field].trim();
}

function isRowDirty(
  draft: EditableRowDraft,
  baseline: BulkEditProductPreviewRow,
): boolean {
  return (
    isFieldDirty("sku", draft, baseline) ||
    isFieldDirty("ean", draft, baseline) ||
    isFieldDirty("priceGross", draft, baseline) ||
    isFieldDirty("currency", draft, baseline) ||
    isFieldDirty("stockQuantity", draft, baseline)
  );
}

function parseIdsParam(raw: string | null): readonly string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result.slice(0, 100);
}

export function BulkEditWorkspace() {
  const t = useTranslations("products.bulkEdit");
  const tProductStatus = useTranslations("products.status");
  const tErrors = useTranslations("products.errors");
  const toast = useToast();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();

  const productIds = useMemo(
    () => parseIdsParam(searchParams.get("ids")),
    [searchParams],
  );
  const initialWarehouseId = searchParams.get("warehouseId") ?? undefined;
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<
    string | undefined
  >(initialWarehouseId);

  const [baselines, setBaselines] = useState<
    Record<string, BulkEditProductPreviewRow>
  >({});
  const [drafts, setDrafts] = useState<Record<string, EditableRowDraft>>({});
  const [rowResults, setRowResults] = useState<
    Record<string, BulkEditProductRowResult>
  >({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [stockReason, setStockReason] = useState("");

  const warehousesQuery = useQuery({
    queryKey: queryKeys.warehouses.list(),
    queryFn: ({ signal }) => listWarehouses(signal),
    staleTime: 60_000,
  });

  const previewQuery = useQuery({
    queryKey: queryKeys.products.bulkEditPreview(
      productIds,
      selectedWarehouseId,
    ),
    queryFn: ({ signal }) =>
      previewBulkEditProducts(
        {
          productIds: [...productIds],
          warehouseId: selectedWarehouseId,
        },
        signal,
      ),
    enabled: productIds.length > 0,
  });

  const resolvedWarehouseId =
    selectedWarehouseId ?? previewQuery.data?.warehouseId ?? undefined;

  const rows = useMemo(
    () =>
      (previewQuery.data?.rows ?? []).map((r) => baselines[r.variantId] ?? r),
    [previewQuery.data?.rows, baselines],
  );

  const canEditCatalog = previewQuery.data?.canEditCatalog ?? false;
  const canEditStock = previewQuery.data?.canEditStock ?? false;

  const dirtyRows = useMemo(
    () =>
      rows.filter((row) => {
        const draft = drafts[row.variantId];
        return draft ? isRowDirty(draft, row) : false;
      }),
    [rows, drafts],
  );

  const validationByVariant = useMemo(() => {
    const map: Record<string, RowValidationErrors> = {};
    for (const row of dirtyRows) {
      const draft = drafts[row.variantId];
      if (!draft) continue;
      const errs = validateDraft(draft, row, canEditCatalog, canEditStock);
      if (Object.keys(errs).length > 0) {
        map[row.variantId] = errs;
      }
    }
    return map;
  }, [dirtyRows, drafts, canEditCatalog, canEditStock]);

  const hasValidationErrors = Object.keys(validationByVariant).length > 0;
  const hasStockEdits = useMemo(
    () =>
      dirtyRows.some((row) => {
        const draft = drafts[row.variantId];
        return draft ? isFieldDirty("stockQuantity", draft, row) : false;
      }),
    [dirtyRows, drafts],
  );

  useEffect(() => {
    if (dirtyRows.length === 0) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [dirtyRows.length]);

  const applyLatestBaseline = (
    variantId: string,
    latest: BulkEditProductLatestValues,
    alsoResetDraft: boolean,
  ) => {
    const baseRow = rows.find((r) => r.variantId === variantId);
    if (!baseRow) return;
    const updated: BulkEditProductPreviewRow = {
      ...baseRow,
      sku: latest.sku,
      ean: latest.ean,
      priceGross: latest.priceGross,
      currency: latest.currency,
      updatedAt: latest.updatedAt,
      stockOnHand:
        latest.stockOnHand !== null ? latest.stockOnHand : baseRow.stockOnHand,
      stockVersion:
        latest.stockVersion !== null
          ? latest.stockVersion
          : baseRow.stockVersion,
    };
    setBaselines((prev) => ({ ...prev, [variantId]: updated }));
    if (alsoResetDraft) {
      setDrafts((d) => omitKey(d, variantId));
    }
  };

  const saveMutation = useMutation<BulkEditProductsResponse, Error>({
    mutationFn: async () => {
      const payloadRows: BulkEditProductRowInput[] = [];
      for (const row of dirtyRows) {
        const draft = drafts[row.variantId];
        if (!draft) continue;
        const item: {
          productId: string;
          variantId: string;
          expectedUpdatedAt: string;
          sku?: string;
          ean?: string | null;
          priceGross?: number;
          currency?: string;
          stockQuantity?: number;
          expectedStockVersion?: number;
        } = {
          productId: row.productId,
          variantId: row.variantId,
          expectedUpdatedAt: row.updatedAt,
        };

        if (canEditCatalog) {
          if (isFieldDirty("sku", draft, row)) {
            item.sku = draft.sku.trim();
          }
          if (isFieldDirty("ean", draft, row)) {
            const trimmedEan = draft.ean.trim();
            item.ean = trimmedEan.length > 0 ? trimmedEan : null;
          }
          if (isFieldDirty("priceGross", draft, row)) {
            item.priceGross = Number(draft.priceGross);
          }
          if (isFieldDirty("currency", draft, row)) {
            item.currency = draft.currency.trim().toUpperCase();
          }
        }

        if (
          canEditStock &&
          isFieldDirty("stockQuantity", draft, row) &&
          row.stockVersion !== null
        ) {
          item.stockQuantity = Number(draft.stockQuantity.trim());
          item.expectedStockVersion = row.stockVersion;
        }

        payloadRows.push(item);
      }

      const idempotencyKey =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      return bulkEditProducts(
        {
          warehouseId: hasStockEdits ? resolvedWarehouseId : undefined,
          reason:
            hasStockEdits && stockReason.trim().length > 0
              ? stockReason.trim()
              : undefined,
          rows: payloadRows,
        },
        idempotencyKey,
      );
    },
    onSuccess: async (data) => {
      setConfirmOpen(false);
      const nextResults: Record<string, BulkEditProductRowResult> = {};
      for (const result of data.results) {
        nextResults[result.variantId] = result;
        if (result.status === "UPDATED" && result.latestValues) {
          applyLatestBaseline(result.variantId, result.latestValues, true);
        }
      }
      setRowResults(nextResults);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.products.all() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all() }),
      ]);

      const toastTitle = t("savedToastTitle");
      const toastDescription = t("savedToastDescription", {
        updated: data.updatedCount,
        conflicts: data.conflictCount,
        errors: data.errorCount,
      });
      if (data.conflictCount > 0 || data.errorCount > 0) {
        toast.warning(toastTitle, toastDescription);
      } else {
        toast.success(toastTitle, toastDescription);
      }
    },
  });

  const updateDraftField = (
    variantId: string,
    field: keyof EditableRowDraft,
    value: string,
  ) => {
    const baseRow = rows.find((r) => r.variantId === variantId);
    if (!baseRow) return;
    setDrafts((prev) => {
      const current = prev[variantId] ?? rowToDraft(baseRow);
      return {
        ...prev,
        [variantId]: {
          ...current,
          [field]: value,
        },
      };
    });
    setRowResults((prev) =>
      prev[variantId] ? omitKey(prev, variantId) : prev,
    );
  };

  const revertRow = (variantId: string) => {
    setDrafts((prev) => omitKey(prev, variantId));
    setRowResults((prev) =>
      prev[variantId] ? omitKey(prev, variantId) : prev,
    );
  };

  const revertAll = () => {
    setDrafts({});
    setRowResults({});
  };

  const warehouses = warehousesQuery.data?.data ?? [];
  const activeWarehouseName =
    warehouses.find((w) => w.id === resolvedWarehouseId)?.name ??
    previewQuery.data?.warehouseName ??
    t("noWarehouse");

  if (productIds.length === 0) {
    return (
      <EmptyState
        title={t("emptySelectionTitle")}
        description={t("emptySelectionDescription")}
        action={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/products" />}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            <span>{t("backToProducts")}</span>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/products" />}
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            <span>{t("backToProducts")}</span>
          </Button>

          <div className="flex items-center gap-2">
            <Warehouse
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <Select
              value={resolvedWarehouseId ?? "__none__"}
              onValueChange={(val) => {
                if (val && val !== "__none__") {
                  setSelectedWarehouseId(val);
                  setBaselines({});
                  setDrafts({});
                  setRowResults({});
                }
              }}
            >
              <SelectTrigger
                aria-label={t("warehouseLabel")}
                className="h-8 w-[220px] text-xs"
              >
                <SelectValue>{activeWarehouseName}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={canEditCatalog ? "secondary" : "outline"}>
              {canEditCatalog ? t("catalogEditable") : t("catalogReadOnly")}
            </Badge>
            <Badge variant={canEditStock ? "secondary" : "outline"}>
              {canEditStock ? t("stockEditable") : t("stockReadOnly")}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {t("modifiedCount", {
              modified: dirtyRows.length,
              total: rows.length,
            })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={dirtyRows.length === 0 || saveMutation.isPending}
            onClick={revertAll}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            <span>{t("revertAll")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              dirtyRows.length === 0 ||
              hasValidationErrors ||
              saveMutation.isPending
            }
            onClick={() => {
              saveMutation.reset();
              setConfirmOpen(true);
            }}
          >
            <Save aria-hidden="true" className="size-3.5" />
            <span>{t("saveChanges", { count: dirtyRows.length })}</span>
          </Button>
        </div>
      </div>

      {previewQuery.isError ? (
        <ProblemAlert
          title={
            isApiProblemError(previewQuery.error) &&
            previewQuery.error.status === 403
              ? tErrors("permissionDeniedTitle")
              : tErrors("loadFailedTitle")
          }
          error={previewQuery.error}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => previewQuery.refetch()}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              <span>{t("revertAll")}</span>
            </Button>
          }
        />
      ) : null}

      {saveMutation.isError ? (
        <ProblemAlert
          title={
            isApiProblemError(saveMutation.error) &&
            saveMutation.error.status === 403
              ? tErrors("permissionDeniedTitle")
              : t("saveFailedTitle")
          }
          error={saveMutation.error}
        />
      ) : null}

      {previewQuery.isLoading ? (
        <DataTableSkeleton rows={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t("emptyRowsTitle")}
          description={t("emptyRowsDescription")}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="min-w-[220px]">
                  {t("columns.productVariant")}
                </TableHead>
                <TableHead scope="col" className="min-w-[150px]">
                  {t("columns.sku")}
                </TableHead>
                <TableHead scope="col" className="min-w-[140px]">
                  {t("columns.ean")}
                </TableHead>
                <TableHead scope="col" className="min-w-[120px]">
                  {t("columns.priceGross")}
                </TableHead>
                <TableHead scope="col" className="w-[96px]">
                  {t("columns.currency")}
                </TableHead>
                <TableHead scope="col" className="min-w-[150px]">
                  {t("columns.stock")}
                </TableHead>
                <TableHead scope="col" className="min-w-[170px] text-right">
                  {t("columns.status")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const draft = drafts[row.variantId] ?? rowToDraft(row);
                const rowErr = validationByVariant[row.variantId];
                const result = rowResults[row.variantId];
                const dirty = isRowDirty(draft, row);
                const isConflict = result?.status === "CONFLICT";
                const isValidationErr = result?.status === "VALIDATION_ERROR";
                const isUpdated = result?.status === "UPDATED";

                const stockDirty = isFieldDirty("stockQuantity", draft, row);
                const parsedStock = Number(draft.stockQuantity.trim());
                const stockDelta =
                  row.stockOnHand !== null &&
                  draft.stockQuantity.trim().length > 0 &&
                  Number.isInteger(parsedStock)
                    ? parsedStock - row.stockOnHand
                    : null;

                return (
                  <TableRow
                    key={row.variantId}
                    className={cn(
                      isConflict || isValidationErr
                        ? "bg-destructive/5"
                        : dirty
                          ? "bg-amber-500/5"
                          : undefined,
                    )}
                  >
                    <TableCell className="align-top">
                      <div className="space-y-1">
                        <div className="font-medium text-foreground">
                          {row.productName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{row.variantName}</span>
                          <StatusBadge
                            label={tProductStatus(row.productStatus)}
                            tone={mapProductStatusTone(row.productStatus)}
                          />
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="align-top">
                      <Input
                        aria-label={`${row.productName} ${t("columns.sku")}`}
                        value={draft.sku}
                        disabled={!canEditCatalog}
                        onChange={(e) =>
                          updateDraftField(row.variantId, "sku", e.target.value)
                        }
                        className={cn(
                          "h-8 font-mono text-xs",
                          isFieldDirty("sku", draft, row) &&
                            "border-amber-500/60 bg-amber-500/10",
                          rowErr?.sku && "border-destructive bg-destructive/10",
                        )}
                      />
                      {rowErr?.sku ? (
                        <p className="mt-1 text-[11px] text-destructive">
                          {t("validation.skuInvalid")}
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell className="align-top">
                      <Input
                        aria-label={`${row.productName} ${t("columns.ean")}`}
                        value={draft.ean}
                        placeholder="—"
                        disabled={!canEditCatalog}
                        onChange={(e) =>
                          updateDraftField(row.variantId, "ean", e.target.value)
                        }
                        className={cn(
                          "h-8 font-mono text-xs",
                          isFieldDirty("ean", draft, row) &&
                            "border-amber-500/60 bg-amber-500/10",
                        )}
                      />
                    </TableCell>

                    <TableCell className="align-top">
                      <Input
                        aria-label={`${row.productName} ${t("columns.priceGross")}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={draft.priceGross}
                        disabled={!canEditCatalog}
                        onChange={(e) =>
                          updateDraftField(
                            row.variantId,
                            "priceGross",
                            e.target.value,
                          )
                        }
                        className={cn(
                          "h-8 text-right text-xs tabular-nums",
                          isFieldDirty("priceGross", draft, row) &&
                            "border-amber-500/60 bg-amber-500/10",
                          rowErr?.priceGross &&
                            "border-destructive bg-destructive/10",
                        )}
                      />
                      {rowErr?.priceGross ? (
                        <p className="mt-1 text-[11px] text-destructive">
                          {t("validation.priceInvalid")}
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell className="align-top">
                      <Input
                        aria-label={`${row.productName} ${t("columns.currency")}`}
                        maxLength={3}
                        value={draft.currency}
                        disabled={!canEditCatalog}
                        onChange={(e) =>
                          updateDraftField(
                            row.variantId,
                            "currency",
                            e.target.value.toUpperCase(),
                          )
                        }
                        className={cn(
                          "h-8 font-mono text-xs uppercase",
                          isFieldDirty("currency", draft, row) &&
                            "border-amber-500/60 bg-amber-500/10",
                          rowErr?.currency &&
                            "border-destructive bg-destructive/10",
                        )}
                      />
                      {rowErr?.currency ? (
                        <p className="mt-1 text-[11px] text-destructive">
                          {t("validation.currencyInvalid")}
                        </p>
                      ) : null}
                    </TableCell>

                    <TableCell className="align-top">
                      {row.stockOnHand === null ? (
                        <span className="text-xs text-muted-foreground">
                          {t("stockUnavailable")}
                        </span>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <Input
                              aria-label={`${row.productName} ${t("columns.stock")}`}
                              type="number"
                              step="1"
                              min="0"
                              value={draft.stockQuantity}
                              disabled={!canEditStock || !resolvedWarehouseId}
                              onChange={(e) =>
                                updateDraftField(
                                  row.variantId,
                                  "stockQuantity",
                                  e.target.value,
                                )
                              }
                              className={cn(
                                "h-8 w-24 text-right text-xs tabular-nums",
                                stockDirty &&
                                  "border-amber-500/60 bg-amber-500/10",
                                rowErr?.stockQuantity &&
                                  "border-destructive bg-destructive/10",
                              )}
                            />
                            {stockDirty &&
                            stockDelta !== null &&
                            stockDelta !== 0 ? (
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-[10px] tabular-nums",
                                  stockDelta > 0
                                    ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                                    : "border-amber-500/40 text-amber-700 dark:text-amber-400",
                                )}
                              >
                                {stockDelta > 0
                                  ? `+${stockDelta}`
                                  : String(stockDelta)}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-muted-foreground tabular-nums">
                            {t("currentStockMeta", {
                              onHand: row.stockOnHand,
                              reserved: row.stockReserved ?? 0,
                            })}
                          </div>
                          {rowErr?.stockQuantity ? (
                            <p className="text-[11px] text-destructive">
                              {t("validation.stockInvalid")}
                            </p>
                          ) : null}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="align-top text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        {isConflict && result.latestValues ? (
                          <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-left text-[11px]">
                            <div className="flex items-center gap-1 font-medium text-destructive">
                              <AlertTriangle
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                              <span>{t("conflictTitle")}</span>
                            </div>
                            <div className="text-muted-foreground tabular-nums">
                              {t("serverValues", {
                                price: result.latestValues.priceGross,
                                currency: result.latestValues.currency,
                                stock: result.latestValues.stockOnHand ?? "—",
                              })}
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                if (result.latestValues) {
                                  applyLatestBaseline(
                                    row.variantId,
                                    result.latestValues,
                                    true,
                                  );
                                }
                                setRowResults((prev) =>
                                  omitKey(prev, row.variantId),
                                );
                              }}
                            >
                              {t("acceptServer")}
                            </Button>
                          </div>
                        ) : isValidationErr ? (
                          <div className="text-left text-[11px] text-destructive">
                            {result.error ?? t("validationErrorFallback")}
                          </div>
                        ) : isUpdated ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                          >
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-3"
                            />
                            <span>{t("rowSaved")}</span>
                          </Badge>
                        ) : dirty ? (
                          <div className="flex items-center gap-1.5">
                            <Badge variant="secondary">{t("rowDirty")}</Badge>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => revertRow(row.variantId)}
                            >
                              {t("revertRow")}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {t("rowClean")}
                          </span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <ConfirmActionDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("confirmTitle", { count: dirtyRows.length })}
        description={t("confirmDescription", {
          count: dirtyRows.length,
          warehouse: activeWarehouseName,
        })}
        confirmLabel={t("confirmSubmit")}
        pendingLabel={t("confirmPending")}
        errorTitle={t("saveFailedTitle")}
        error={saveMutation.error}
        isPending={saveMutation.isPending}
        onConfirm={() => {
          saveMutation.mutate();
        }}
      >
        {hasStockEdits ? (
          <div className="space-y-1.5">
            <label
              htmlFor="bulk-edit-stock-reason"
              className="text-xs font-medium text-foreground"
            >
              {t("stockReasonLabel")}
            </label>
            <Input
              id="bulk-edit-stock-reason"
              value={stockReason}
              onChange={(e) => setStockReason(e.target.value)}
              placeholder={t("stockReasonPlaceholder")}
              className="h-8 text-xs"
            />
          </div>
        ) : null}
      </ConfirmActionDialog>
    </div>
  );
}
