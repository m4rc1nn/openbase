"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MAX_BULK_EDIT_PREVIEW_CHUNK,
  type BulkEditOfferPreviewRow,
  type BulkEditOfferRowInput,
  type BulkEditOfferRowResult,
  type BulkEditOffersPreviewResponse,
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
import { useToast } from "@/components/openbase/toast-provider";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { bulkEditOffers, previewBulkEditOffers } from "@/lib/api/bulk-edit";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

interface OfferDraft {
  readonly syncStockEnabled: boolean;
  readonly maxPublishedStock: string;
}

interface OfferValidationErrors {
  readonly maxPublishedStock?: "maxStockInvalid";
}

function offerRowToDraft(row: BulkEditOfferPreviewRow): OfferDraft {
  return {
    syncStockEnabled: row.syncStockEnabled ?? false,
    maxPublishedStock:
      row.maxPublishedStock !== null && row.maxPublishedStock !== undefined
        ? String(row.maxPublishedStock)
        : "",
  };
}

function isOfferFieldDirty(
  field: keyof OfferDraft,
  draft: OfferDraft,
  row: BulkEditOfferPreviewRow,
): boolean {
  if (!row.editable) return false;
  const base = offerRowToDraft(row);
  if (field === "syncStockEnabled") {
    return draft.syncStockEnabled !== base.syncStockEnabled;
  }
  return draft.maxPublishedStock.trim() !== base.maxPublishedStock.trim();
}

function isOfferRowDirty(
  draft: OfferDraft,
  row: BulkEditOfferPreviewRow,
  activeFields?: readonly string[],
): boolean {
  const active = activeFields ? new Set(activeFields) : null;
  const checks: (keyof OfferDraft)[] = [
    "syncStockEnabled",
    "maxPublishedStock",
  ];
  return checks.some(
    (field) =>
      (!active || active.has(field)) && isOfferFieldDirty(field, draft, row),
  );
}

function resetOfferDraftField(
  draft: OfferDraft,
  row: BulkEditOfferPreviewRow,
  fieldId: string,
): OfferDraft {
  const base = offerRowToDraft(row);
  switch (fieldId) {
    case "syncStockEnabled":
      return { ...draft, syncStockEnabled: base.syncStockEnabled };
    case "maxPublishedStock":
      return { ...draft, maxPublishedStock: base.maxPublishedStock };
    default:
      return draft;
  }
}

function validateOfferDraft(
  draft: OfferDraft,
  offerMaxStockEnabled: boolean,
  activeFields?: readonly string[],
): OfferValidationErrors {
  const active = activeFields ? new Set(activeFields) : null;
  if (!offerMaxStockEnabled || (active && !active.has("maxPublishedStock"))) {
    return {};
  }
  const trimmed = draft.maxPublishedStock.trim();
  if (trimmed.length === 0) {
    return {};
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return { maxPublishedStock: "maxStockInvalid" };
  }
  return {};
}

async function fetchAllOffersPreview(
  selectionId: string | null,
  offerIds: readonly string[],
  signal?: AbortSignal,
): Promise<BulkEditOffersPreviewResponse> {
  if (selectionId) {
    const first = await previewBulkEditOffers(
      { selectionId, offset: 0, limit: MAX_BULK_EDIT_PREVIEW_CHUNK },
      signal,
    );
    const allRows = [...first.rows];
    let offset = MAX_BULK_EDIT_PREVIEW_CHUNK;
    while (offset < first.totalCount) {
      const next = await previewBulkEditOffers(
        { selectionId, offset, limit: MAX_BULK_EDIT_PREVIEW_CHUNK },
        signal,
      );
      allRows.push(...next.rows);
      offset += MAX_BULK_EDIT_PREVIEW_CHUNK;
    }
    return { ...first, rows: allRows };
  }
  return previewBulkEditOffers(
    { offerIds: offerIds.slice(0, MAX_BULK_EDIT_PREVIEW_CHUNK) },
    signal,
  );
}

export function OffersBulkEditWorkspace() {
  const t = useTranslations("marketplaceOffers.bulkEdit");
  const tOffers = useTranslations("marketplaceOffers");
  const tBulk = useTranslations("bulkEdit");
  const toast = useToast();
  const queryClient = useQueryClient();
  const {
    selectionId,
    ids: offerIds,
    hasSelection,
    previewKey,
  } = useBulkEditSelection();

  const storedFields = useUiStore((s) => s.bulkEditFields);
  const setStoredFields = useUiStore((s) => s.setBulkEditFields);

  const [baselines, setBaselines] = useState<
    Record<string, BulkEditOfferPreviewRow>
  >({});
  const [drafts, setDrafts] = useState<Record<string, OfferDraft>>({});
  const [results, setResults] = useState<
    Record<string, BulkEditOfferRowResult>
  >({});
  const [search, setSearch] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingProgress, setSavingProgress] = useState<{
    readonly completed: number;
    readonly total: number;
  } | null>(null);

  const previewQuery = useQuery({
    queryKey: queryKeys.bulkEdit.offersPreview(previewKey),
    queryFn: ({ signal }) =>
      fetchAllOffersPreview(selectionId, offerIds, signal),
    enabled: hasSelection,
  });

  const canEditOffers = previewQuery.data?.canEditOffers ?? false;
  const offerMaxStockEnabled = previewQuery.data?.offerMaxStockEnabled ?? false;

  const activeFields = useMemo(() => {
    const saved = storedFields["offers"];
    const base = saved && saved.length > 0 ? saved : ["syncStockEnabled"];
    const filtered = base.filter(
      (id) => id !== "maxPublishedStock" || offerMaxStockEnabled,
    );
    return filtered.length > 0 ? filtered : ["syncStockEnabled"];
  }, [offerMaxStockEnabled, storedFields]);

  const rows = useMemo(
    () => (previewQuery.data?.rows ?? []).map((r) => baselines[r.offerId] ?? r),
    [baselines, previewQuery.data?.rows],
  );

  const toggleField = useCallback(
    (fieldId: string) => {
      const exists = activeFields.includes(fieldId);
      if (exists && activeFields.length <= 1) return;
      const next = exists
        ? activeFields.filter((id) => id !== fieldId)
        : [...activeFields, fieldId];
      setStoredFields("offers", next);
      if (exists) {
        setDrafts((prev) => {
          const nextDrafts: Record<string, OfferDraft> = {};
          for (const [offerId, draft] of Object.entries(prev)) {
            const base = rows.find((r) => r.offerId === offerId);
            if (!base) continue;
            const reset = resetOfferDraftField(draft, base, fieldId);
            if (isOfferRowDirty(reset, base, next)) {
              nextDrafts[offerId] = reset;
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
        const d = drafts[r.offerId];
        return d ? isOfferRowDirty(d, r, activeFields) : false;
      }),
    [activeFields, drafts, rows],
  );

  const validationByOffer = useMemo(() => {
    const map: Record<string, OfferValidationErrors> = {};
    for (const r of dirtyRows) {
      const d = drafts[r.offerId];
      if (!d) continue;
      const errs = validateOfferDraft(d, offerMaxStockEnabled, activeFields);
      if (Object.keys(errs).length > 0) {
        map[r.offerId] = errs;
      }
    }
    return map;
  }, [activeFields, dirtyRows, drafts, offerMaxStockEnabled]);

  const hasValidationErrors = Object.keys(validationByOffer).length > 0;

  useUnsavedChangesGuard(dirtyRows.length > 0);

  const updateField = useCallback(
    <K extends keyof OfferDraft>(
      offerId: string,
      field: K,
      value: OfferDraft[K],
    ) => {
      const base = rows.find((r) => r.offerId === offerId);
      if (!base || !base.editable) return;
      setDrafts((prev) => {
        const curr = prev[offerId] ?? offerRowToDraft(base);
        return { ...prev, [offerId]: { ...curr, [field]: value } };
      });
      setResults((prev) => (prev[offerId] ? omitKey(prev, offerId) : prev));
    },
    [rows],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const activeFieldSet = new Set(activeFields);
      const payloads: BulkEditOfferRowInput[] = [];
      for (const row of dirtyRows) {
        if (!row.listingId || !row.listingUpdatedAt) continue;
        const draft = drafts[row.offerId] ?? offerRowToDraft(row);
        const maxTrimmed = draft.maxPublishedStock.trim();
        payloads.push({
          offerId: row.offerId,
          listingId: row.listingId,
          expectedListingUpdatedAt: row.listingUpdatedAt,
          ...(activeFieldSet.has("syncStockEnabled") &&
          isOfferFieldDirty("syncStockEnabled", draft, row)
            ? { syncStockEnabled: draft.syncStockEnabled }
            : {}),
          ...(offerMaxStockEnabled &&
          activeFieldSet.has("maxPublishedStock") &&
          isOfferFieldDirty("maxPublishedStock", draft, row)
            ? {
                maxPublishedStock:
                  maxTrimmed.length > 0 ? Number(maxTrimmed) : null,
              }
            : {}),
        });
      }

      setSavingProgress({ completed: 0, total: payloads.length });

      try {
        return await runChunkedBulkSave<
          BulkEditOfferRowInput,
          BulkEditOfferRowResult
        >({
          items: payloads,
          keyPrefix: "offers",
          saveChunk: (chunk, idempotencyKey) =>
            bulkEditOffers({ rows: [...chunk] }, idempotencyKey),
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
      const nextResults: Record<string, BulkEditOfferRowResult> = {};
      const nextBaselines: Record<string, BulkEditOfferPreviewRow> = {};
      const toClear = new Set<string>();

      for (const r of data.results) {
        nextResults[r.offerId] = r;
        if (r.status === "UPDATED" && r.latestValues) {
          const base = rows.find((row) => row.offerId === r.offerId);
          if (base) {
            nextBaselines[r.offerId] = {
              ...base,
              syncStockEnabled: r.latestValues.syncStockEnabled,
              maxPublishedStock: r.latestValues.maxPublishedStock,
              listingUpdatedAt: r.latestValues.listingUpdatedAt,
            };
            toClear.add(r.offerId);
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
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.marketplaceOffers.all(),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.products.all() }),
      ]);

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
    readonly BulkEditFieldDef<BulkEditOfferPreviewRow, OfferDraft>[]
  >(
    () => [
      {
        id: "syncStockEnabled",
        label: t("fields.syncStock"),
        widthClass: "min-w-44",
        readOnly: !canEditOffers,
        supportsPaste: false,
        isFieldDirty: (d, r) => isOfferFieldDirty("syncStockEnabled", d, r),
        renderCell: ({ row, rowId, draft }) =>
          row.editable ? (
            <div className="flex h-9 items-center gap-2">
              <Checkbox
                id={`offer-sync-${rowId}`}
                checked={draft.syncStockEnabled}
                disabled={!canEditOffers}
                onCheckedChange={(checked) =>
                  updateField(rowId, "syncStockEnabled", Boolean(checked))
                }
              />
              <label
                htmlFor={`offer-sync-${rowId}`}
                className="cursor-pointer text-xs font-medium"
              >
                {draft.syncStockEnabled ? t("syncOn") : t("syncOff")}
              </label>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">
              {row.nonEditableReason === "ARCHIVED"
                ? t("nonEditableArchived")
                : row.nonEditableReason === "UNLINKED"
                  ? t("nonEditableUnlinked")
                  : t("notEditable")}
            </span>
          ),
      },
      {
        id: "maxPublishedStock",
        label: t("fields.maxStock"),
        widthClass: "min-w-40",
        hidden: !offerMaxStockEnabled,
        readOnly: !canEditOffers,
        supportsPaste: true,
        isFieldDirty: (d, r) => isOfferFieldDirty("maxPublishedStock", d, r),
        getFieldError: (id) => {
          const k = validationByOffer[id]?.maxPublishedStock;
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
            type="number"
            step="1"
            min="1"
            placeholder={t("noCapPlaceholder")}
            value={draft.maxPublishedStock}
            disabled={!canEditOffers || !row.editable}
            aria-label={`${row.title} ${t("fields.maxStock")}`}
            aria-invalid={Boolean(errorMessage)}
            data-bulk-col="maxPublishedStock"
            data-bulk-row-idx={rowIndex}
            onChange={(e) =>
              updateField(rowId, "maxPublishedStock", e.target.value)
            }
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className={cn(
              "h-9 text-right text-sm tabular-nums",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
              errorMessage && "border-destructive",
            )}
          />
        ),
      },
    ],
    [canEditOffers, offerMaxStockEnabled, t, updateField, validationByOffer],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.externalOfferId.toLowerCase().includes(q) ||
        (r.linkedVariantSku ?? "").toLowerCase().includes(q),
    );
  }, [rows, search]);

  return (
    <BulkEditShell
      title={t("pageTitle")}
      subtitle={t("pageSubtitle")}
      backHref="/marketplace-offers"
      backLabel={t("backToOffers")}
      hasSelection={hasSelection}
      emptyTitle={t("emptySelectionTitle")}
      emptyDescription={t("emptySelectionDescription")}
      isLoading={previewQuery.isPending}
      loadingLabel={t("pageTitle")}
      previewError={previewQuery.error}
      previewErrorTitle={tOffers("errors.loadFailedTitle")}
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
        getRowId={(r) => r.offerId}
        itemColumnLabel={t("columnOffer")}
        getIdentity={(r) => ({
          eyebrow: r.integrationName,
          title: r.title,
          imageUrl: r.imageUrl,
          subtitle: r.linkedVariantSku ?? r.externalOfferId,
          statusLabel: r.editable ? undefined : t("notEditable"),
          statusTone: r.editable ? "neutral" : "warning",
        })}
        fields={fields}
        activeFieldIds={activeFields}
        getDraft={(r) => drafts[r.offerId] ?? offerRowToDraft(r)}
        isRowDirty={(r) => {
          const d = drafts[r.offerId];
          return d ? isOfferRowDirty(d, r, activeFields) : false;
        }}
        getRowConflict={(offerId): BulkEditRowConflict | undefined => {
          const res = results[offerId];
          if (res?.status !== "CONFLICT" || !res.latestValues) {
            return undefined;
          }
          return {
            message: t("conflictTitle"),
            serverSummary: `${res.latestValues.syncStockEnabled ? t("syncOn") : t("syncOff")}`,
            onApplyServer: () => {
              const base = rows.find((r) => r.offerId === offerId);
              const latest = res.latestValues;
              if (!base || !latest) return;
              setBaselines((prev) => ({
                ...prev,
                [offerId]: {
                  ...base,
                  syncStockEnabled: latest.syncStockEnabled,
                  maxPublishedStock: latest.maxPublishedStock,
                  listingUpdatedAt: latest.listingUpdatedAt,
                },
              }));
              setDrafts((prev) => omitKey(prev, offerId));
              setResults((prev) => omitKey(prev, offerId));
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
          if (fieldId !== "maxPublishedStock") return;
          for (let offset = 0; offset < values.length; offset += 1) {
            const target = visibleRows[startIdx + offset];
            const val = values[offset];
            if (!target || !target.editable || val === undefined) continue;
            updateField(target.offerId, "maxPublishedStock", val);
          }
        }}
        emptyMessage={tBulk("noMatchingItems")}
      />
    </BulkEditShell>
  );
}
