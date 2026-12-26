"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MAX_BULK_EDIT_PREVIEW_CHUNK,
  type BulkEditCoreProductPreviewRow,
  type BulkEditCoreProductRowInput,
  type BulkEditCoreProductRowResult,
  type BulkEditProductPreviewRow,
  type BulkEditProductRowInput,
  type BulkEditProductRowResult,
  type BulkEditProductsPreviewResponse,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import {
  createBulkEditAttemptId,
  notifyBulkEditResult,
  omitKey,
  runChunkedBulkSave,
  useBulkEditSelection,
  useUnsavedChangesGuard,
} from "@/components/bulk-edit";
import { useAuth } from "@/components/layout/auth-context";
import { useToast } from "@/components/openbase/toast-provider";
import { bulkEditProducts, previewBulkEditProducts } from "@/lib/api/products";
import { queryKeys } from "@/lib/query-keys";
import { useUiStore } from "@/stores/ui-store";
import {
  DEFAULT_CORE_PRODUCT_FIELDS,
  applyCoreLatestBaseline,
  coreRowToDraft,
  isCoreFieldDirty,
  isCoreRowDirty,
  resetCoreDraftField,
  validateCoreDraft,
  type CoreProductDraft,
  type CoreProductValidationErrors,
} from "./core-products-config";
import {
  DEFAULT_VARIANT_FIELDS,
  applyVariantLatestBaseline,
  isVariantFieldDirty,
  isVariantRowDirty,
  resetVariantDraftField,
  validateVariantDraft,
  variantRowToDraft,
  type VariantDraft,
  type VariantValidationErrors,
} from "./variants-config";

function deriveCoreFallback(
  rows: readonly BulkEditProductPreviewRow[],
): BulkEditCoreProductPreviewRow[] {
  const seen = new Map<string, BulkEditCoreProductPreviewRow>();
  const variantCountByProduct = new Map<string, number>();
  for (const r of rows) {
    variantCountByProduct.set(
      r.productId,
      (variantCountByProduct.get(r.productId) ?? 0) + 1,
    );
  }
  for (const r of rows) {
    if (seen.has(r.productId)) continue;
    const count = variantCountByProduct.get(r.productId) ?? 1;
    seen.set(r.productId, {
      productId: r.productId,
      name: r.productName,
      category: null,
      description: null,
      imageUrl: r.productImageUrl ?? r.variantImageUrl ?? null,
      status: r.productStatus,
      variantCount: count,
      singleVariantId: count === 1 ? r.variantId : null,
      singleVariantName: count === 1 ? r.variantName : null,
      singleVariantUpdatedAt: count === 1 ? r.updatedAt : null,
      updatedAt: r.updatedAt,
    });
  }
  return Array.from(seen.values());
}

async function fetchAllPreviewChunks(
  params: {
    readonly selectionId: string | null;
    readonly productIds: readonly string[];
    readonly variantIds: readonly string[];
  },
  signal?: AbortSignal,
): Promise<BulkEditProductsPreviewResponse> {
  const variantIdsParam =
    params.variantIds.length > 0 ? { variantIds: [...params.variantIds] } : {};
  if (params.selectionId) {
    const first = await previewBulkEditProducts(
      {
        selectionId: params.selectionId,
        ...variantIdsParam,
        offset: 0,
        limit: MAX_BULK_EDIT_PREVIEW_CHUNK,
      },
      signal,
    );
    const total = first.totalProductsCount ?? first.coreProducts?.length ?? 0;
    const allCore = [...(first.coreProducts ?? [])];
    const allRows = [...first.rows];
    let offset = MAX_BULK_EDIT_PREVIEW_CHUNK;
    while (offset < total) {
      const next = await previewBulkEditProducts(
        {
          selectionId: params.selectionId,
          ...variantIdsParam,
          offset,
          limit: MAX_BULK_EDIT_PREVIEW_CHUNK,
        },
        signal,
      );
      if (next.coreProducts) {
        allCore.push(...next.coreProducts);
      }
      allRows.push(...next.rows);
      offset += MAX_BULK_EDIT_PREVIEW_CHUNK;
    }
    return {
      ...first,
      coreProducts: allCore,
      rows: allRows,
    };
  }

  const chunks: string[][] = [];
  for (
    let i = 0;
    i < params.productIds.length;
    i += MAX_BULK_EDIT_PREVIEW_CHUNK
  ) {
    chunks.push(params.productIds.slice(i, i + MAX_BULK_EDIT_PREVIEW_CHUNK));
  }
  const firstChunk = chunks[0];
  if (!firstChunk || firstChunk.length === 0) {
    return { canEditCatalog: false, canEditStock: false, rows: [] };
  }
  const first = await previewBulkEditProducts(
    { productIds: firstChunk, ...variantIdsParam },
    signal,
  );
  const allCore = [...(first.coreProducts ?? [])];
  const allRows = [...first.rows];
  for (let i = 1; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (!chunk) continue;
    const next = await previewBulkEditProducts(
      { productIds: chunk, ...variantIdsParam },
      signal,
    );
    if (next.coreProducts) {
      allCore.push(...next.coreProducts);
    }
    allRows.push(...next.rows);
  }
  return {
    ...first,
    ...(first.coreProducts ? { coreProducts: allCore } : {}),
    rows: allRows,
  };
}

export function useProductsBulkEdit() {
  const t = useTranslations("products.bulkEdit");
  const toast = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const {
    selectionId,
    ids: productIds,
    variantIds,
    hasSelection,
    previewKey,
  } = useBulkEditSelection();

  const [coreBaselines, setCoreBaselines] = useState<
    Record<string, BulkEditCoreProductPreviewRow>
  >({});
  const [coreDrafts, setCoreDrafts] = useState<
    Record<string, CoreProductDraft>
  >({});
  const [coreResults, setCoreResults] = useState<
    Record<string, BulkEditCoreProductRowResult>
  >({});

  const [variantBaselines, setVariantBaselines] = useState<
    Record<string, BulkEditProductPreviewRow>
  >({});
  const [variantDrafts, setVariantDrafts] = useState<
    Record<string, VariantDraft>
  >({});
  const [variantResults, setVariantResults] = useState<
    Record<string, BulkEditProductRowResult>
  >({});

  const [syncSingleVariantName, setSyncSingleVariantName] = useState(true);
  const [stockReason, setStockReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingProgress, setSavingProgress] = useState<{
    readonly completed: number;
    readonly total: number;
  } | null>(null);

  const previewQuery = useQuery({
    queryKey: queryKeys.bulkEdit.productsPreview(previewKey),
    queryFn: ({ signal }) =>
      fetchAllPreviewChunks({ selectionId, productIds, variantIds }, signal),
    enabled: hasSelection,
  });

  const storedFields = useUiStore((s) => s.bulkEditFields);
  const setStoredFields = useUiStore((s) => s.setBulkEditFields);

  const canEditCatalog = previewQuery.data?.canEditCatalog ?? false;
  const canEditStock = previewQuery.data?.canEditStock ?? false;
  const canViewMargin = Boolean(user?.scopes.includes("analytics:read"));
  const purchaseCostEnabled =
    (previewQuery.data?.purchaseCostEnabled ?? false) && canViewMargin;

  const activeCoreFields = useMemo(() => {
    const saved = storedFields["products:core"];
    return saved && saved.length > 0 ? saved : [...DEFAULT_CORE_PRODUCT_FIELDS];
  }, [storedFields]);

  const activeVariantFields = useMemo(() => {
    const saved = storedFields["products:variants"];
    const base =
      saved && saved.length > 0 ? saved : [...DEFAULT_VARIANT_FIELDS];
    const filtered = base.filter((id) => {
      if (
        (id === "stockQuantity" ||
          id === "safetyStock" ||
          id === "minStockAlert") &&
        !canEditStock
      ) {
        return false;
      }
      if (id === "purchasePriceGross" && !purchaseCostEnabled) return false;
      return true;
    });
    return filtered.length > 0 ? filtered : [...DEFAULT_VARIANT_FIELDS];
  }, [canEditStock, purchaseCostEnabled, storedFields]);

  const coreProducts = useMemo(() => {
    const rawCore =
      previewQuery.data?.coreProducts ??
      deriveCoreFallback(previewQuery.data?.rows ?? []);
    return rawCore.map((p) => coreBaselines[p.productId] ?? p);
  }, [coreBaselines, previewQuery.data?.coreProducts, previewQuery.data?.rows]);

  const variants = useMemo(
    () =>
      (previewQuery.data?.rows ?? []).map(
        (r) => variantBaselines[r.variantId] ?? r,
      ),
    [previewQuery.data?.rows, variantBaselines],
  );

  const toggleCoreField = useCallback(
    (fieldId: string) => {
      const exists = activeCoreFields.includes(fieldId);
      if (exists && activeCoreFields.length <= 1) return;
      const next = exists
        ? activeCoreFields.filter((id) => id !== fieldId)
        : [...activeCoreFields, fieldId];
      setStoredFields("products:core", next);
      if (exists) {
        setCoreDrafts((prev) => {
          const nextDrafts: Record<string, CoreProductDraft> = {};
          for (const [productId, draft] of Object.entries(prev)) {
            const base = coreProducts.find((p) => p.productId === productId);
            if (!base) continue;
            const reset = resetCoreDraftField(draft, base, fieldId);
            if (isCoreRowDirty(reset, base, next)) {
              nextDrafts[productId] = reset;
            }
          }
          return nextDrafts;
        });
      }
    },
    [activeCoreFields, coreProducts, setStoredFields],
  );

  const toggleVariantField = useCallback(
    (fieldId: string) => {
      const exists = activeVariantFields.includes(fieldId);
      if (exists && activeVariantFields.length <= 1) return;
      const next = exists
        ? activeVariantFields.filter((id) => id !== fieldId)
        : [...activeVariantFields, fieldId];
      setStoredFields("products:variants", next);
      if (exists) {
        setVariantDrafts((prev) => {
          const nextDrafts: Record<string, VariantDraft> = {};
          for (const [variantId, draft] of Object.entries(prev)) {
            const base = variants.find((v) => v.variantId === variantId);
            if (!base) continue;
            const reset = resetVariantDraftField(draft, base, fieldId);
            if (isVariantRowDirty(reset, base, next)) {
              nextDrafts[variantId] = reset;
            }
          }
          return nextDrafts;
        });
        if (fieldId === "stockQuantity") {
          setStockReason("");
        }
      }
    },
    [activeVariantFields, setStoredFields, variants],
  );

  const dirtyCoreRows = useMemo(
    () =>
      coreProducts.filter((row) => {
        const draft = coreDrafts[row.productId];
        return draft ? isCoreRowDirty(draft, row, activeCoreFields) : false;
      }),
    [activeCoreFields, coreDrafts, coreProducts],
  );

  const dirtyVariantRows = useMemo(
    () =>
      variants.filter((row) => {
        const draft = variantDrafts[row.variantId];
        return draft
          ? isVariantRowDirty(draft, row, activeVariantFields)
          : false;
      }),
    [activeVariantFields, variantDrafts, variants],
  );

  const coreValidationErrors = useMemo(() => {
    const map: Record<string, CoreProductValidationErrors> = {};
    for (const row of dirtyCoreRows) {
      const draft = coreDrafts[row.productId];
      if (!draft) continue;
      const errs = validateCoreDraft(draft, activeCoreFields);
      if (Object.keys(errs).length > 0) {
        map[row.productId] = errs;
      }
    }
    return map;
  }, [activeCoreFields, coreDrafts, dirtyCoreRows]);

  const variantValidationErrors = useMemo(() => {
    const map: Record<string, VariantValidationErrors> = {};
    for (const row of dirtyVariantRows) {
      const draft = variantDrafts[row.variantId];
      if (!draft) continue;
      const errs = validateVariantDraft(
        draft,
        row,
        canEditCatalog,
        canEditStock,
        purchaseCostEnabled,
        activeVariantFields,
      );
      if (Object.keys(errs).length > 0) {
        map[row.variantId] = errs;
      }
    }
    return map;
  }, [
    activeVariantFields,
    canEditCatalog,
    canEditStock,
    dirtyVariantRows,
    purchaseCostEnabled,
    variantDrafts,
  ]);

  const hasValidationErrors =
    Object.keys(coreValidationErrors).length > 0 ||
    Object.keys(variantValidationErrors).length > 0;

  const hasStockEdits = useMemo(
    () =>
      dirtyVariantRows.some((row) => {
        const draft = variantDrafts[row.variantId];
        if (!draft) return false;
        return (
          (activeVariantFields.includes("stockQuantity") &&
            isVariantFieldDirty("stockQuantity", draft, row)) ||
          (activeVariantFields.includes("safetyStock") &&
            isVariantFieldDirty("safetyStock", draft, row)) ||
          (activeVariantFields.includes("minStockAlert") &&
            isVariantFieldDirty("minStockAlert", draft, row))
        );
      }),
    [activeVariantFields, dirtyVariantRows, variantDrafts],
  );

  const totalDirtyCount = dirtyCoreRows.length + dirtyVariantRows.length;

  useUnsavedChangesGuard(totalDirtyCount > 0);

  const updateCoreField = useCallback(
    <K extends keyof CoreProductDraft>(
      productId: string,
      field: K,
      value: CoreProductDraft[K],
    ) => {
      const base = coreProducts.find((p) => p.productId === productId);
      if (!base) return;
      setCoreDrafts((prev) => {
        const current = prev[productId] ?? coreRowToDraft(base);
        return {
          ...prev,
          [productId]: { ...current, [field]: value },
        };
      });
      setCoreResults((prev) =>
        prev[productId] ? omitKey(prev, productId) : prev,
      );
    },
    [coreProducts],
  );

  const updateVariantField = useCallback(
    (variantId: string, field: keyof VariantDraft, value: string) => {
      const base = variants.find((v) => v.variantId === variantId);
      if (!base) return;
      setVariantDrafts((prev) => {
        const current = prev[variantId] ?? variantRowToDraft(base);
        return {
          ...prev,
          [variantId]: { ...current, [field]: value },
        };
      });
      setVariantResults((prev) =>
        prev[variantId] ? omitKey(prev, variantId) : prev,
      );
    },
    [variants],
  );

  const revertCoreRow = useCallback((productId: string) => {
    setCoreDrafts((prev) => omitKey(prev, productId));
    setCoreResults((prev) =>
      prev[productId] ? omitKey(prev, productId) : prev,
    );
  }, []);

  const revertVariantRow = useCallback((variantId: string) => {
    setVariantDrafts((prev) => omitKey(prev, variantId));
    setVariantResults((prev) =>
      prev[variantId] ? omitKey(prev, variantId) : prev,
    );
  }, []);

  const syncCounterpartsFromCore = useCallback(
    (
      updates: readonly {
        readonly productId: string;
        readonly singleVariantId: string | null;
        readonly latest: NonNullable<
          BulkEditCoreProductRowResult["latestValues"]
        >;
      }[],
    ) => {
      if (updates.length === 0) return;
      setVariantBaselines((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const { productId, singleVariantId, latest } of updates) {
          for (const v of variants) {
            if (v.productId !== productId) continue;
            const current = next[v.variantId] ?? v;
            const isSingle = singleVariantId === v.variantId;
            next[v.variantId] = {
              ...current,
              productName: latest.name,
              productStatus: latest.status,
              ...(isSingle
                ? {
                    variantName:
                      latest.singleVariantName ?? current.variantName,
                    updatedAt:
                      latest.singleVariantUpdatedAt ?? current.updatedAt,
                  }
                : {}),
            };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [variants],
  );

  const syncCounterpartsFromVariants = useCallback(
    (
      updates: readonly {
        readonly variantId: string;
        readonly latest: NonNullable<BulkEditProductRowResult["latestValues"]>;
      }[],
    ) => {
      if (updates.length === 0) return;
      setCoreBaselines((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const { variantId, latest } of updates) {
          const coreMatch = coreProducts.find(
            (p) => p.singleVariantId === variantId,
          );
          if (!coreMatch) continue;
          const current = next[coreMatch.productId] ?? coreMatch;
          next[coreMatch.productId] = {
            ...current,
            singleVariantName: latest.variantName ?? current.singleVariantName,
            singleVariantUpdatedAt: latest.updatedAt,
          };
          changed = true;
        }
        return changed ? next : prev;
      });
    },
    [coreProducts],
  );

  const applyServerCoreBaseline = useCallback(
    (productId: string) => {
      const result = coreResults[productId];
      const base = coreProducts.find((p) => p.productId === productId);
      if (!result?.latestValues || !base) return;
      const updated = applyCoreLatestBaseline(base, result.latestValues);
      setCoreBaselines((prev) => ({ ...prev, [productId]: updated }));
      syncCounterpartsFromCore([
        {
          productId,
          singleVariantId: base.singleVariantId,
          latest: result.latestValues,
        },
      ]);
      setCoreDrafts((prev) => omitKey(prev, productId));
      setCoreResults((prev) => omitKey(prev, productId));
    },
    [coreProducts, coreResults, syncCounterpartsFromCore],
  );

  const applyServerVariantBaseline = useCallback(
    (variantId: string) => {
      const result = variantResults[variantId];
      const base = variants.find((v) => v.variantId === variantId);
      if (!result?.latestValues || !base) return;
      const updated = applyVariantLatestBaseline(base, result.latestValues);
      setVariantBaselines((prev) => ({ ...prev, [variantId]: updated }));
      syncCounterpartsFromVariants([
        { variantId, latest: result.latestValues },
      ]);
      setVariantDrafts((prev) => omitKey(prev, variantId));
      setVariantResults((prev) => omitKey(prev, variantId));
    },
    [syncCounterpartsFromVariants, variantResults, variants],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const activeCoreSet = new Set(activeCoreFields);
      const activeVariantSet = new Set(activeVariantFields);

      // Track variants whose variantName is explicitly edited so core
      // `syncSingleVariantName` does not self-conflict in the same save.
      const explicitVariantNameEditedIds = new Set<string>();
      if (activeVariantSet.has("variantName")) {
        for (const row of dirtyVariantRows) {
          const draft = variantDrafts[row.variantId];
          if (draft && isVariantFieldDirty("variantName", draft, row)) {
            explicitVariantNameEditedIds.add(row.variantId);
          }
        }
      }

      const corePayloads: BulkEditCoreProductRowInput[] = [];
      for (const row of dirtyCoreRows) {
        const draft = coreDrafts[row.productId];
        if (!draft) continue;
        const nameDirty =
          activeCoreSet.has("name") && isCoreFieldDirty("name", draft, row);
        const categoryDirty =
          activeCoreSet.has("category") &&
          isCoreFieldDirty("category", draft, row);
        const descDirty =
          activeCoreSet.has("description") &&
          isCoreFieldDirty("description", draft, row);
        const statusDirty =
          activeCoreSet.has("status") && isCoreFieldDirty("status", draft, row);

        const shouldSyncSingle =
          syncSingleVariantName &&
          nameDirty &&
          row.singleVariantId !== null &&
          !explicitVariantNameEditedIds.has(row.singleVariantId);

        corePayloads.push({
          productId: row.productId,
          expectedUpdatedAt: row.updatedAt,
          ...(nameDirty ? { name: draft.name.trim() } : {}),
          ...(categoryDirty
            ? {
                category:
                  draft.category.trim().length > 0
                    ? draft.category.trim()
                    : null,
              }
            : {}),
          ...(descDirty
            ? {
                description:
                  draft.description.trim().length > 0
                    ? draft.description.trim()
                    : null,
              }
            : {}),
          ...(statusDirty ? { status: draft.status } : {}),
          ...(shouldSyncSingle
            ? {
                syncSingleVariantName: true,
                ...(row.singleVariantUpdatedAt
                  ? {
                      expectedSingleVariantUpdatedAt:
                        row.singleVariantUpdatedAt,
                    }
                  : {}),
              }
            : {}),
        });
      }

      const variantPayloads: BulkEditProductRowInput[] = [];
      for (const row of dirtyVariantRows) {
        const draft = variantDrafts[row.variantId];
        if (!draft) continue;
        const item: {
          productId: string;
          variantId: string;
          expectedUpdatedAt: string;
          variantName?: string;
          sku?: string;
          ean?: string | null;
          vatRate?: number | null;
          purchasePriceGross?: number | null;
          priceGross?: number;
          currency?: string;
          stockQuantity?: number;
          safetyStock?: number;
          minStockAlert?: number | null;
          expectedStockVersion?: number;
        } = {
          productId: row.productId,
          variantId: row.variantId,
          expectedUpdatedAt: row.updatedAt,
        };

        if (canEditCatalog) {
          if (
            activeVariantSet.has("variantName") &&
            isVariantFieldDirty("variantName", draft, row)
          ) {
            item.variantName = draft.variantName.trim();
          }
          if (
            activeVariantSet.has("sku") &&
            isVariantFieldDirty("sku", draft, row)
          ) {
            item.sku = draft.sku.trim();
          }
          if (
            activeVariantSet.has("ean") &&
            isVariantFieldDirty("ean", draft, row)
          ) {
            const trimmedEan = draft.ean.trim();
            item.ean = trimmedEan.length > 0 ? trimmedEan : null;
          }
          if (
            activeVariantSet.has("vatRate") &&
            isVariantFieldDirty("vatRate", draft, row)
          ) {
            const trimmedVat = draft.vatRate.trim();
            item.vatRate = trimmedVat.length > 0 ? Number(trimmedVat) : null;
          }
          if (
            purchaseCostEnabled &&
            activeVariantSet.has("purchasePriceGross") &&
            isVariantFieldDirty("purchasePriceGross", draft, row)
          ) {
            const trimmedPurchase = draft.purchasePriceGross.trim();
            item.purchasePriceGross =
              trimmedPurchase.length > 0 ? Number(trimmedPurchase) : null;
          }
          if (
            activeVariantSet.has("priceGross") &&
            isVariantFieldDirty("priceGross", draft, row)
          ) {
            item.priceGross = Number(draft.priceGross);
          }
          if (
            activeVariantSet.has("currency") &&
            isVariantFieldDirty("currency", draft, row)
          ) {
            item.currency = draft.currency.trim().toUpperCase();
          }
        }

        if (canEditStock && row.stockVersion !== null) {
          const stockDirty =
            activeVariantSet.has("stockQuantity") &&
            isVariantFieldDirty("stockQuantity", draft, row);
          const safetyDirty =
            activeVariantSet.has("safetyStock") &&
            isVariantFieldDirty("safetyStock", draft, row);
          const minAlertDirty =
            activeVariantSet.has("minStockAlert") &&
            isVariantFieldDirty("minStockAlert", draft, row);

          if (stockDirty) {
            item.stockQuantity = Number(draft.stockQuantity.trim());
          }
          if (safetyDirty) {
            item.safetyStock = Number(draft.safetyStock.trim());
          }
          if (minAlertDirty) {
            const trimmedAlert = draft.minStockAlert.trim();
            item.minStockAlert =
              trimmedAlert.length > 0 ? Number(trimmedAlert) : null;
          }
          if (stockDirty || safetyDirty || minAlertDirty) {
            item.expectedStockVersion = row.stockVersion;
          }
        }

        variantPayloads.push(item);
      }

      const attemptId = createBulkEditAttemptId();
      const totalToSave = corePayloads.length + variantPayloads.length;
      setSavingProgress({ completed: 0, total: totalToSave });

      try {
        const coreSummary = await runChunkedBulkSave<
          BulkEditCoreProductRowInput,
          BulkEditCoreProductRowResult
        >({
          items: corePayloads,
          keyPrefix: "core",
          attemptId,
          saveChunk: async (chunk, idempotencyKey) => {
            const res = await bulkEditProducts(
              { coreProducts: [...chunk] },
              idempotencyKey,
            );
            return {
              updatedCount: res.updatedCount,
              conflictCount: res.conflictCount,
              errorCount: res.errorCount,
              results: res.coreProductResults ?? [],
            };
          },
          onProgress: (completed) => {
            setSavingProgress({ completed, total: totalToSave });
          },
        });

        const variantSummary = await runChunkedBulkSave<
          BulkEditProductRowInput,
          BulkEditProductRowResult
        >({
          items: variantPayloads,
          keyPrefix: "var",
          attemptId,
          saveChunk: (chunk, idempotencyKey) =>
            bulkEditProducts(
              {
                reason:
                  hasStockEdits && stockReason.trim().length > 0
                    ? stockReason.trim()
                    : undefined,
                rows: [...chunk],
              },
              idempotencyKey,
            ),
          onProgress: (completed) => {
            setSavingProgress({
              completed: corePayloads.length + completed,
              total: totalToSave,
            });
          },
        });

        return {
          updatedCount: coreSummary.updatedCount + variantSummary.updatedCount,
          conflictCount:
            coreSummary.conflictCount + variantSummary.conflictCount,
          errorCount: coreSummary.errorCount + variantSummary.errorCount,
          coreProductResults: coreSummary.results,
          results: variantSummary.results,
        };
      } finally {
        setSavingProgress(null);
      }
    },
    onSuccess: async (data) => {
      setConfirmOpen(false);

      const nextCoreResults: Record<string, BulkEditCoreProductRowResult> = {};
      const nextCoreBaselines: Record<string, BulkEditCoreProductPreviewRow> =
        {};
      const coreIdsToClear = new Set<string>();
      const coreCounterpartUpdates: {
        readonly productId: string;
        readonly singleVariantId: string | null;
        readonly latest: NonNullable<
          BulkEditCoreProductRowResult["latestValues"]
        >;
      }[] = [];

      for (const r of data.coreProductResults) {
        nextCoreResults[r.productId] = r;
        if (r.status === "UPDATED" && r.latestValues) {
          const base = coreProducts.find((p) => p.productId === r.productId);
          if (base) {
            nextCoreBaselines[r.productId] = applyCoreLatestBaseline(
              base,
              r.latestValues,
            );
            coreIdsToClear.add(r.productId);
            coreCounterpartUpdates.push({
              productId: r.productId,
              singleVariantId: base.singleVariantId,
              latest: r.latestValues,
            });
          }
        }
      }

      if (Object.keys(nextCoreBaselines).length > 0) {
        setCoreBaselines((prev) => ({ ...prev, ...nextCoreBaselines }));
        syncCounterpartsFromCore(coreCounterpartUpdates);
        setCoreDrafts((prev) =>
          Object.fromEntries(
            Object.entries(prev).filter(([key]) => !coreIdsToClear.has(key)),
          ),
        );
      }
      setCoreResults(nextCoreResults);

      const nextVariantResults: Record<string, BulkEditProductRowResult> = {};
      const nextVariantBaselines: Record<string, BulkEditProductPreviewRow> =
        {};
      const variantIdsToClear = new Set<string>();
      const variantCounterpartUpdates: {
        readonly variantId: string;
        readonly latest: NonNullable<BulkEditProductRowResult["latestValues"]>;
      }[] = [];

      for (const r of data.results) {
        nextVariantResults[r.variantId] = r;
        if (r.status === "UPDATED" && r.latestValues) {
          const base = variants.find((v) => v.variantId === r.variantId);
          if (base) {
            nextVariantBaselines[r.variantId] = applyVariantLatestBaseline(
              base,
              r.latestValues,
            );
            variantIdsToClear.add(r.variantId);
            variantCounterpartUpdates.push({
              variantId: r.variantId,
              latest: r.latestValues,
            });
          }
        }
      }

      if (Object.keys(nextVariantBaselines).length > 0) {
        setVariantBaselines((prev) => ({ ...prev, ...nextVariantBaselines }));
        syncCounterpartsFromVariants(variantCounterpartUpdates);
        setVariantDrafts((prev) =>
          Object.fromEntries(
            Object.entries(prev).filter(([key]) => !variantIdsToClear.has(key)),
          ),
        );
      }
      setVariantResults(nextVariantResults);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.products.all() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all() }),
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

  return {
    hasSelection,
    variantIds,
    previewQuery,
    canEditCatalog,
    canEditStock,
    purchaseCostEnabled,
    activeCoreFields,
    activeVariantFields,
    toggleCoreField,
    toggleVariantField,
    coreProducts,
    variants,
    coreDrafts,
    variantDrafts,
    coreResults,
    variantResults,
    dirtyCoreRows,
    dirtyVariantRows,
    coreValidationErrors,
    variantValidationErrors,
    hasValidationErrors,
    hasStockEdits,
    totalDirtyCount,
    syncSingleVariantName,
    setSyncSingleVariantName,
    stockReason,
    setStockReason,
    confirmOpen,
    setConfirmOpen,
    savingProgress,
    saveMutation,
    updateCoreField,
    updateVariantField,
    revertCoreRow,
    revertVariantRow,
    applyServerCoreBaseline,
    applyServerVariantBaseline,
  };
}
