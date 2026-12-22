"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MAX_BULK_EDIT_PREVIEW_CHUNK,
  ProductStatus,
  type BulkEditSetPreviewRow,
  type BulkEditSetRowInput,
  type BulkEditSetRowResult,
  type BulkEditSetsPreviewResponse,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import {
  BulkEditFieldBar,
  BulkEditGrid,
  BulkEditShell,
  notifyBulkEditResult,
  omitKey,
  runChunkedBulkSave,
  useBulkEditSelection,
  useUnsavedChangesGuard,
  type BulkEditFieldDef,
  type BulkEditRowConflict,
} from "@/components/bulk-edit";
import { mapProductStatusTone } from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bulkEditSets, previewBulkEditSets } from "@/lib/api/bulk-edit";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

interface SetDraft {
  readonly name: string;
  readonly sku: string;
  readonly ean: string;
  readonly status: ProductStatus;
}

interface SetValidationErrors {
  readonly name?: "nameInvalid";
  readonly sku?: "skuInvalid";
}

function setRowToDraft(row: BulkEditSetPreviewRow): SetDraft {
  return {
    name: row.name,
    sku: row.sku,
    ean: row.ean ?? "",
    status: row.status,
  };
}

function isSetFieldDirty(
  field: keyof SetDraft,
  draft: SetDraft,
  row: BulkEditSetPreviewRow,
): boolean {
  const base = setRowToDraft(row);
  if (field === "status") return draft.status !== base.status;
  return draft[field].trim() !== base[field].trim();
}

function isSetRowDirty(
  draft: SetDraft,
  row: BulkEditSetPreviewRow,
  activeFields?: readonly string[],
): boolean {
  const active = activeFields ? new Set(activeFields) : null;
  const checks: (keyof SetDraft)[] = ["name", "sku", "ean", "status"];
  return checks.some(
    (field) =>
      (!active || active.has(field)) && isSetFieldDirty(field, draft, row),
  );
}

function resetSetDraftField(
  draft: SetDraft,
  row: BulkEditSetPreviewRow,
  fieldId: string,
): SetDraft {
  const base = setRowToDraft(row);
  switch (fieldId) {
    case "name":
      return { ...draft, name: base.name };
    case "sku":
      return { ...draft, sku: base.sku };
    case "ean":
      return { ...draft, ean: base.ean };
    case "status":
      return { ...draft, status: base.status };
    default:
      return draft;
  }
}

function validateSetDraft(
  draft: SetDraft,
  activeFields?: readonly string[],
): SetValidationErrors {
  const active = activeFields ? new Set(activeFields) : null;
  const errors: { name?: "nameInvalid"; sku?: "skuInvalid" } = {};
  if (
    (!active || active.has("name")) &&
    (draft.name.trim().length === 0 || draft.name.trim().length > 255)
  ) {
    errors.name = "nameInvalid";
  }
  if (
    (!active || active.has("sku")) &&
    (draft.sku.trim().length === 0 || draft.sku.trim().length > 128)
  ) {
    errors.sku = "skuInvalid";
  }
  return errors;
}

async function fetchAllSetsPreview(
  selectionId: string | null,
  productIds: readonly string[],
  signal?: AbortSignal,
): Promise<BulkEditSetsPreviewResponse> {
  if (selectionId) {
    const first = await previewBulkEditSets(
      { selectionId, offset: 0, limit: MAX_BULK_EDIT_PREVIEW_CHUNK },
      signal,
    );
    const allRows = [...first.rows];
    let offset = MAX_BULK_EDIT_PREVIEW_CHUNK;
    while (offset < first.totalCount) {
      const next = await previewBulkEditSets(
        { selectionId, offset, limit: MAX_BULK_EDIT_PREVIEW_CHUNK },
        signal,
      );
      allRows.push(...next.rows);
      offset += MAX_BULK_EDIT_PREVIEW_CHUNK;
    }
    return { ...first, rows: allRows };
  }
  return previewBulkEditSets(
    { productIds: productIds.slice(0, MAX_BULK_EDIT_PREVIEW_CHUNK) },
    signal,
  );
}

export function SetsBulkEditWorkspace() {
  const t = useTranslations("bundles.bulkEdit");
  const tBundles = useTranslations("bundles");
  const tBulk = useTranslations("bulkEdit");
  const tStatus = useTranslations("products.status");
  const toast = useToast();
  const queryClient = useQueryClient();
  const {
    selectionId,
    ids: productIds,
    hasSelection,
    previewKey,
  } = useBulkEditSelection();

  const storedFields = useUiStore((s) => s.bulkEditFields);
  const setStoredFields = useUiStore((s) => s.setBulkEditFields);
  const activeFields = useMemo(() => {
    const saved = storedFields["sets"];
    return saved && saved.length > 0 ? saved : ["name"];
  }, [storedFields]);

  const [baselines, setBaselines] = useState<
    Record<string, BulkEditSetPreviewRow>
  >({});
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [results, setResults] = useState<Record<string, BulkEditSetRowResult>>(
    {},
  );
  const [search, setSearch] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingProgress, setSavingProgress] = useState<{
    readonly completed: number;
    readonly total: number;
  } | null>(null);

  const previewQuery = useQuery({
    queryKey: queryKeys.bulkEdit.setsPreview(previewKey),
    queryFn: ({ signal }) =>
      fetchAllSetsPreview(selectionId, productIds, signal),
    enabled: hasSelection,
  });

  const canEditCatalog = previewQuery.data?.canEditCatalog ?? false;
  const rows = useMemo(
    () =>
      (previewQuery.data?.rows ?? []).map((r) => baselines[r.variantId] ?? r),
    [baselines, previewQuery.data?.rows],
  );

  const toggleField = useCallback(
    (fieldId: string) => {
      const exists = activeFields.includes(fieldId);
      if (exists && activeFields.length <= 1) return;
      const next = exists
        ? activeFields.filter((id) => id !== fieldId)
        : [...activeFields, fieldId];
      setStoredFields("sets", next);
      if (exists) {
        setDrafts((prev) => {
          const nextDrafts: Record<string, SetDraft> = {};
          for (const [variantId, draft] of Object.entries(prev)) {
            const base = rows.find((r) => r.variantId === variantId);
            if (!base) continue;
            const reset = resetSetDraftField(draft, base, fieldId);
            if (isSetRowDirty(reset, base, next)) {
              nextDrafts[variantId] = reset;
            }
          }
          return nextDrafts;
        });
      }
    },
    [activeFields, rows, setStoredFields],
  );

  const dirtyRows = useMemo(
    () =>
      rows.filter((r) => {
        const d = drafts[r.variantId];
        return d ? isSetRowDirty(d, r, activeFields) : false;
      }),
    [activeFields, drafts, rows],
  );

  const validationBySet = useMemo(() => {
    const map: Record<string, SetValidationErrors> = {};
    for (const r of dirtyRows) {
      const d = drafts[r.variantId];
      if (!d) continue;
      const errs = validateSetDraft(d, activeFields);
      if (Object.keys(errs).length > 0) {
        map[r.variantId] = errs;
      }
    }
    return map;
  }, [activeFields, dirtyRows, drafts]);

  const hasValidationErrors = Object.keys(validationBySet).length > 0;

  useUnsavedChangesGuard(dirtyRows.length > 0);

  const updateField = useCallback(
    <K extends keyof SetDraft>(
      variantId: string,
      field: K,
      value: SetDraft[K],
    ) => {
      const base = rows.find((r) => r.variantId === variantId);
      if (!base) return;
      setDrafts((prev) => {
        const curr = prev[variantId] ?? setRowToDraft(base);
        return { ...prev, [variantId]: { ...curr, [field]: value } };
      });
      setResults((prev) => (prev[variantId] ? omitKey(prev, variantId) : prev));
    },
    [rows],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const activeFieldSet = new Set(activeFields);
      const payloads: BulkEditSetRowInput[] = dirtyRows.map((row) => {
        const draft = drafts[row.variantId] ?? setRowToDraft(row);
        return {
          productId: row.productId,
          variantId: row.variantId,
          expectedUpdatedAt: row.updatedAt,
          expectedVariantUpdatedAt: row.variantUpdatedAt,
          ...(activeFieldSet.has("name") && isSetFieldDirty("name", draft, row)
            ? { name: draft.name.trim() }
            : {}),
          ...(activeFieldSet.has("sku") && isSetFieldDirty("sku", draft, row)
            ? { sku: draft.sku.trim() }
            : {}),
          ...(activeFieldSet.has("ean") && isSetFieldDirty("ean", draft, row)
            ? {
                ean: draft.ean.trim().length > 0 ? draft.ean.trim() : null,
              }
            : {}),
          ...(activeFieldSet.has("status") &&
          isSetFieldDirty("status", draft, row)
            ? { status: draft.status }
            : {}),
        };
      });

      setSavingProgress({ completed: 0, total: payloads.length });

      try {
        return await runChunkedBulkSave<
          BulkEditSetRowInput,
          BulkEditSetRowResult
        >({
          items: payloads,
          keyPrefix: "sets",
          saveChunk: (chunk, idempotencyKey) =>
            bulkEditSets({ rows: [...chunk] }, idempotencyKey),
          onProgress: (completed) => {
            setSavingProgress({ completed, total: payloads.length });
          },
        });
      } finally {
        setSavingProgress(null);
      }
    },
    onSuccess: async (data) => {
      setConfirmOpen(false);
      const nextResults: Record<string, BulkEditSetRowResult> = {};
      const nextBaselines: Record<string, BulkEditSetPreviewRow> = {};
      const toClear = new Set<string>();

      for (const r of data.results) {
        nextResults[r.variantId] = r;
        if (r.status === "UPDATED" && r.latestValues) {
          const base = rows.find((row) => row.variantId === r.variantId);
          if (base) {
            nextBaselines[r.variantId] = {
              ...base,
              ...r.latestValues,
            };
            for (const sibling of rows) {
              if (
                sibling.productId === r.productId &&
                sibling.variantId !== r.variantId
              ) {
                nextBaselines[sibling.variantId] = {
                  ...(nextBaselines[sibling.variantId] ?? sibling),
                  name: r.latestValues.name,
                  status: r.latestValues.status,
                  updatedAt: r.latestValues.updatedAt,
                };
              }
            }
            toClear.add(r.variantId);
          }
        }
      }
      if (Object.keys(nextBaselines).length > 0) {
        setBaselines((prev) => ({ ...prev, ...nextBaselines }));
        setDrafts((prev) =>
          Object.fromEntries(
            Object.entries(prev).filter(([key]) => !toClear.has(key)),
          ),
        );
      }
      setResults(nextResults);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });

      notifyBulkEditResult(
        toast,
        t("savedToastTitle"),
        t("savedToastDescription", {
          updated: data.updatedCount,
          conflicts: data.conflictCount,
          errors: data.errorCount,
        }),
        data,
      );
    },
  });

  const fields = useMemo<
    readonly BulkEditFieldDef<BulkEditSetPreviewRow, SetDraft>[]
  >(
    () => [
      {
        id: "name",
        label: t("fields.setName"),
        widthClass: "min-w-72",
        readOnly: !canEditCatalog,
        supportsPaste: true,
        isFieldDirty: (d, r) => isSetFieldDirty("name", d, r),
        getFieldError: (id) => {
          const k = validationBySet[id]?.name;
          return k ? t(`validation.${k}`) : undefined;
        },
        renderCell: ({
          row,
          rowId,
          rowIndex,
          draft,
          isDirty,
          errorMessage,
          onKeyDown,
          onPaste,
        }) => (
          <Input
            type="text"
            value={draft.name}
            disabled={!canEditCatalog}
            aria-label={`${row.name} ${t("fields.setName")}`}
            aria-invalid={Boolean(errorMessage)}
            data-bulk-col="name"
            data-bulk-row-idx={rowIndex}
            onChange={(e) => updateField(rowId, "name", e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className={cn(
              "h-9 text-sm",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
              errorMessage && "border-destructive",
            )}
          />
        ),
      },
      {
        id: "sku",
        label: t("fields.sku"),
        widthClass: "min-w-40",
        readOnly: !canEditCatalog,
        supportsPaste: true,
        isFieldDirty: (d, r) => isSetFieldDirty("sku", d, r),
        getFieldError: (id) => {
          const k = validationBySet[id]?.sku;
          return k ? t(`validation.${k}`) : undefined;
        },
        renderCell: ({
          row,
          rowId,
          rowIndex,
          draft,
          isDirty,
          errorMessage,
          onKeyDown,
          onPaste,
        }) => (
          <Input
            type="text"
            value={draft.sku}
            disabled={!canEditCatalog}
            aria-label={`${row.name} ${t("fields.sku")}`}
            aria-invalid={Boolean(errorMessage)}
            data-bulk-col="sku"
            data-bulk-row-idx={rowIndex}
            onChange={(e) => updateField(rowId, "sku", e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className={cn(
              "h-9 font-mono text-xs",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
              errorMessage && "border-destructive",
            )}
          />
        ),
      },
      {
        id: "ean",
        label: t("fields.ean"),
        widthClass: "min-w-40",
        readOnly: !canEditCatalog,
        supportsPaste: true,
        isFieldDirty: (d, r) => isSetFieldDirty("ean", d, r),
        renderCell: ({
          row,
          rowId,
          rowIndex,
          draft,
          isDirty,
          onKeyDown,
          onPaste,
        }) => (
          <Input
            type="text"
            value={draft.ean}
            disabled={!canEditCatalog}
            aria-label={`${row.name} ${t("fields.ean")}`}
            data-bulk-col="ean"
            data-bulk-row-idx={rowIndex}
            onChange={(e) => updateField(rowId, "ean", e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className={cn(
              "h-9 font-mono text-xs",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
            )}
          />
        ),
      },
      {
        id: "status",
        label: t("fields.status"),
        widthClass: "min-w-40",
        readOnly: !canEditCatalog,
        supportsPaste: false,
        isFieldDirty: (d, r) => isSetFieldDirty("status", d, r),
        renderCell: ({ row, rowId, draft, isDirty }) => (
          <Select
            value={draft.status}
            disabled={!canEditCatalog}
            onValueChange={(next) => {
              if (!next) return;
              updateField(
                rowId,
                "status",
                next === ProductStatus.ARCHIVED
                  ? ProductStatus.ARCHIVED
                  : ProductStatus.ACTIVE,
              );
            }}
          >
            <SelectTrigger
              aria-label={`${row.name} ${t("fields.status")}`}
              className={cn(
                "h-9 text-sm",
                isDirty && "border-primary/70 ring-1 ring-primary/20",
              )}
            >
              <SelectValue>{tStatus(draft.status)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ProductStatus.ACTIVE}>
                {tStatus("ACTIVE")}
              </SelectItem>
              <SelectItem value={ProductStatus.ARCHIVED}>
                {tStatus("ARCHIVED")}
              </SelectItem>
            </SelectContent>
          </Select>
        ),
      },
    ],
    [canEditCatalog, t, tStatus, updateField, validationBySet],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        (r.ean ?? "").toLowerCase().includes(q),
    );
  }, [rows, search]);

  return (
    <BulkEditShell
      title={t("pageTitle")}
      subtitle={t("pageSubtitle")}
      backHref="/sets"
      backLabel={t("backToSets")}
      hasSelection={hasSelection}
      emptyTitle={t("emptySelectionTitle")}
      emptyDescription={t("emptySelectionDescription")}
      isLoading={previewQuery.isPending}
      loadingLabel={t("pageTitle")}
      previewError={previewQuery.error}
      previewErrorTitle={tBundles("loadErrorTitle")}
      saveError={saveMutation.error}
      saveErrorTitle={t("saveFailedTitle")}
      totalSaveCount={dirtyRows.length}
      canSave={dirtyRows.length > 0 && !hasValidationErrors}
      isSaving={saveMutation.isPending}
      savingProgress={savingProgress}
      onRequestSave={() => setConfirmOpen(true)}
      confirmOpen={confirmOpen}
      onConfirmOpenChange={setConfirmOpen}
      confirmTitle={t("confirmTitle")}
      confirmDescription={t("confirmDescription", { count: dirtyRows.length })}
      confirmSubmitLabel={t("confirmSubmit")}
      onConfirmSave={() => saveMutation.mutate()}
    >
      <BulkEditFieldBar
        fields={fields}
        activeFieldIds={activeFields}
        onToggleField={toggleField}
      />

      <BulkEditGrid
        rows={filteredRows}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("filterPlaceholder")}
        totalRowCount={rows.length}
        getRowId={(r) => r.variantId}
        itemColumnLabel={t("columnSet")}
        getIdentity={(r) => ({
          title: r.name,
          imageUrl: r.imageUrl ?? r.componentImageUrls[0] ?? null,
          subtitle: r.sku,
          statusLabel: tStatus(r.status),
          statusTone: mapProductStatusTone(r.status),
        })}
        fields={fields}
        activeFieldIds={activeFields}
        getDraft={(r) => drafts[r.variantId] ?? setRowToDraft(r)}
        isRowDirty={(r) => {
          const d = drafts[r.variantId];
          return d ? isSetRowDirty(d, r, activeFields) : false;
        }}
        getRowConflict={(variantId): BulkEditRowConflict | undefined => {
          const res = results[variantId];
          if (res?.status !== "CONFLICT" || !res.latestValues) {
            return undefined;
          }
          return {
            message: t("conflictTitle"),
            serverSummary: `${res.latestValues.name} (${res.latestValues.sku})`,
            onApplyServer: () => {
              const base = rows.find((r) => r.variantId === variantId);
              if (!base || !res.latestValues) return;
              setBaselines((prev) => ({
                ...prev,
                [variantId]: { ...base, ...res.latestValues },
              }));
              setDrafts((prev) => omitKey(prev, variantId));
              setResults((prev) => omitKey(prev, variantId));
            },
          };
        }}
        getRowSavedNotice={(id) => results[id]?.status === "UPDATED"}
        getRowValidationError={(id) => {
          const res = results[id];
          return res?.status === "VALIDATION_ERROR" ? res.error : undefined;
        }}
        onRevertRow={(id) => {
          setDrafts((prev) => omitKey(prev, id));
          setResults((prev) => omitKey(prev, id));
        }}
        onPasteColumn={(fieldId, startIdx, values, visibleRows) => {
          for (let offset = 0; offset < values.length; offset += 1) {
            const target = visibleRows[startIdx + offset];
            const val = values[offset];
            if (!target || val === undefined) break;
            if (fieldId === "name" || fieldId === "sku" || fieldId === "ean") {
              updateField(target.variantId, fieldId, val);
            }
          }
        }}
        emptyMessage={tBulk("noMatchingItems")}
      />
    </BulkEditShell>
  );
}
