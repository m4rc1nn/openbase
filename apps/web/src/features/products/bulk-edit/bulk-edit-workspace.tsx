"use client";

import { useCallback, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BulkEditFieldBar,
  BulkEditGrid,
  BulkEditShell,
  type BulkEditRowConflict,
} from "@/components/bulk-edit";
import { mapProductStatusTone } from "@/components/openbase/status-badge";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  coreRowToDraft,
  createCoreProductFields,
  isCoreRowDirty,
  type CoreProductValidationErrors,
} from "./core-products-config";
import { useProductsBulkEdit } from "./use-products-bulk-edit";
import {
  createVariantFields,
  isVariantRowDirty,
  variantRowToDraft,
  type VariantValidationErrors,
} from "./variants-config";

type BulkEditLevelTab = "core" | "variants";

export function BulkEditWorkspace() {
  const t = useTranslations("products.bulkEdit");
  const tBulk = useTranslations("bulkEdit");
  const tProductStatus = useTranslations("products.status");
  const tErrors = useTranslations("products.errors");
  const locale = useLocale();

  const state = useProductsBulkEdit();
  const [activeTab, setActiveTab] = useState<BulkEditLevelTab>(() =>
    state.variantIds.length > 0 ? "variants" : "core",
  );
  const [search, setSearch] = useState("");

  const getCoreValidationMessage = useCallback(
    (
      productId: string,
      field: keyof CoreProductValidationErrors,
    ): string | undefined => {
      const key = state.coreValidationErrors[productId]?.[field];
      return key ? t(`validation.${key}`) : undefined;
    },
    [state.coreValidationErrors, t],
  );

  const getVariantValidationMessage = useCallback(
    (
      variantId: string,
      field: keyof VariantValidationErrors,
    ): string | undefined => {
      const key = state.variantValidationErrors[variantId]?.[field];
      return key ? t(`validation.${key}`) : undefined;
    },
    [state.variantValidationErrors, t],
  );

  const coreFields = useMemo(
    () =>
      createCoreProductFields({
        canEditCatalog: state.canEditCatalog,
        onUpdateField: state.updateCoreField,
        getValidationError: getCoreValidationMessage,
        labels: {
          name: t("fields.productName"),
          category: t("fields.category"),
          description: t("fields.description"),
          status: t("fields.status"),
          statusActive: tProductStatus("ACTIVE"),
          statusArchived: tProductStatus("ARCHIVED"),
          categoryPlaceholder: t("fields.categoryPlaceholder"),
          descriptionPlaceholder: t("fields.descriptionPlaceholder"),
        },
      }),
    [
      getCoreValidationMessage,
      state.canEditCatalog,
      state.updateCoreField,
      t,
      tProductStatus,
    ],
  );

  const variantFields = useMemo(
    () =>
      createVariantFields({
        canEditCatalog: state.canEditCatalog,
        canEditStock: state.canEditStock,
        purchaseCostEnabled: state.purchaseCostEnabled,
        locale,
        onUpdateField: state.updateVariantField,
        getValidationError: getVariantValidationMessage,
        labels: {
          variantName: t("fields.variantName"),
          sku: t("columnSku"),
          ean: t("columnEan"),
          priceGross: t("columnPrice"),
          vatRate: t("fields.vatRate"),
          purchasePriceGross: t("fields.purchasePrice"),
          stock: t("columnStock"),
          safetyStock: t("fields.safetyStock"),
          minStockAlert: t("fields.minStockAlert"),
          wasStock: (qty) => t("wasStock", { count: qty }),
        },
      }),
    [
      getVariantValidationMessage,
      state.canEditCatalog,
      state.canEditStock,
      state.purchaseCostEnabled,
      locale,
      state.updateVariantField,
      t,
    ],
  );

  const filteredCoreRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.coreProducts;
    return state.coreProducts.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        (row.category ?? "").toLowerCase().includes(q),
    );
  }, [search, state.coreProducts]);

  const filteredVariantRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.variants;
    return state.variants.filter(
      (row) =>
        row.productName.toLowerCase().includes(q) ||
        row.variantName.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        (row.ean ?? "").toLowerCase().includes(q),
    );
  }, [search, state.variants]);

  return (
    <BulkEditShell
      title={t("pageTitle")}
      subtitle={t("pageSubtitle")}
      backHref="/products"
      backLabel={t("backToProducts")}
      hasSelection={state.hasSelection}
      emptyTitle={t("emptySelectionTitle")}
      emptyDescription={t("emptySelectionDescription")}
      isLoading={state.previewQuery.isPending}
      loadingLabel={t("loadingPreview")}
      previewError={state.previewQuery.error}
      previewErrorTitle={tErrors("loadFailedTitle")}
      saveError={state.saveMutation.error}
      saveErrorTitle={t("saveFailedTitle")}
      totalSaveCount={state.totalDirtyCount}
      canSave={state.totalDirtyCount > 0 && !state.hasValidationErrors}
      isSaving={state.saveMutation.isPending}
      savingProgress={state.savingProgress}
      onRequestSave={() => state.setConfirmOpen(true)}
      confirmOpen={state.confirmOpen}
      onConfirmOpenChange={state.setConfirmOpen}
      confirmTitle={t("confirmTitle", { count: state.totalDirtyCount })}
      confirmDescription={t("confirmDescription", {
        count: state.totalDirtyCount,
      })}
      confirmSubmitLabel={t("confirmSubmit")}
      onConfirmSave={() => state.saveMutation.mutate()}
    >
      <UnderlineTabBar
        ariaLabel={t("levelTabsAriaLabel")}
        items={[
          {
            id: "core",
            label: t("coreTabLabel", {
              count: state.coreProducts.length,
            }),
            badgeLabel:
              state.dirtyCoreRows.length > 0
                ? t("editedBadge", {
                    count: state.dirtyCoreRows.length,
                  })
                : undefined,
            active: activeTab === "core",
            onSelect: () => setActiveTab("core"),
          },
          {
            id: "variants",
            label: t("variantsTabLabel", {
              count: state.variants.length,
            }),
            badgeLabel:
              state.dirtyVariantRows.length > 0
                ? t("editedBadge", {
                    count: state.dirtyVariantRows.length,
                  })
                : undefined,
            active: activeTab === "variants",
            onSelect: () => setActiveTab("variants"),
          },
        ]}
      />

      {activeTab === "core" ? (
        <>
          <BulkEditFieldBar
            fields={coreFields}
            activeFieldIds={state.activeCoreFields}
            onToggleField={state.toggleCoreField}
            trailingControl={
              state.activeCoreFields.includes("name") &&
              state.canEditCatalog ? (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="sync-single-variant-name"
                    checked={state.syncSingleVariantName}
                    onCheckedChange={(checked) =>
                      state.setSyncSingleVariantName(Boolean(checked))
                    }
                  />
                  <label
                    htmlFor="sync-single-variant-name"
                    className="cursor-pointer text-xs font-normal text-foreground"
                  >
                    {t("syncSingleVariantName")}
                  </label>
                </div>
              ) : undefined
            }
          />

          <BulkEditGrid
            rows={filteredCoreRows}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={t("filterCorePlaceholder")}
            totalRowCount={state.coreProducts.length}
            getRowId={(row) => row.productId}
            itemColumnLabel={t("columnCoreProduct")}
            getIdentity={(row) => ({
              title: row.name,
              imageUrl: row.imageUrl,
              subtitle: t("variantCountSubtitle", {
                count: row.variantCount,
              }),
              statusLabel: tProductStatus(row.status),
              statusTone: mapProductStatusTone(row.status),
            })}
            fields={coreFields}
            activeFieldIds={state.activeCoreFields}
            getDraft={(row) =>
              state.coreDrafts[row.productId] ?? coreRowToDraft(row)
            }
            isRowDirty={(row) => {
              const draft = state.coreDrafts[row.productId];
              return draft
                ? isCoreRowDirty(draft, row, state.activeCoreFields)
                : false;
            }}
            getRowConflict={(productId): BulkEditRowConflict | undefined => {
              const res = state.coreResults[productId];
              if (res?.status !== "CONFLICT" || !res.latestValues) {
                return undefined;
              }
              return {
                message: t("conflictTitle"),
                serverSummary: t("coreConflictServerValues", {
                  name: res.latestValues.name,
                  status: tProductStatus(res.latestValues.status),
                }),
                onApplyServer: () => state.applyServerCoreBaseline(productId),
              };
            }}
            getRowSavedNotice={(productId) =>
              state.coreResults[productId]?.status === "UPDATED"
            }
            getRowValidationError={(productId) => {
              const res = state.coreResults[productId];
              return res?.status === "VALIDATION_ERROR"
                ? (res.error ?? t("validationErrorFallback"))
                : undefined;
            }}
            onRevertRow={state.revertCoreRow}
            onPasteColumn={(fieldId, startIdx, values, visibleRows) => {
              for (let offset = 0; offset < values.length; offset += 1) {
                const target = visibleRows[startIdx + offset];
                const val = values[offset];
                if (!target || val === undefined) break;
                if (fieldId === "name") {
                  state.updateCoreField(target.productId, "name", val);
                } else if (fieldId === "category") {
                  state.updateCoreField(target.productId, "category", val);
                } else if (fieldId === "description") {
                  state.updateCoreField(target.productId, "description", val);
                }
              }
            }}
            emptyMessage={tBulk("noMatchingItems")}
          />
        </>
      ) : (
        <>
          <BulkEditFieldBar
            fields={variantFields}
            activeFieldIds={state.activeVariantFields}
            onToggleField={state.toggleVariantField}
          />

          <BulkEditGrid
            rows={filteredVariantRows}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder={t("filterVariantsPlaceholder")}
            totalRowCount={state.variants.length}
            getRowId={(row) => row.variantId}
            itemColumnLabel={t("columnVariantItem")}
            getIdentity={(row) => ({
              eyebrow: row.productName,
              title: row.variantName,
              imageUrl: row.variantImageUrl ?? row.productImageUrl,
              subtitle: row.sku,
              statusLabel: tProductStatus(row.productStatus),
              statusTone: mapProductStatusTone(row.productStatus),
            })}
            fields={variantFields}
            activeFieldIds={state.activeVariantFields}
            getDraft={(row) =>
              state.variantDrafts[row.variantId] ?? variantRowToDraft(row)
            }
            isRowDirty={(row) => {
              const draft = state.variantDrafts[row.variantId];
              return draft
                ? isVariantRowDirty(draft, row, state.activeVariantFields)
                : false;
            }}
            getRowConflict={(variantId): BulkEditRowConflict | undefined => {
              const res = state.variantResults[variantId];
              if (res?.status !== "CONFLICT" || !res.latestValues) {
                return undefined;
              }
              return {
                message: t("conflictTitle"),
                serverSummary: t("conflictServerValues", {
                  sku: res.latestValues.sku,
                  price: res.latestValues.priceGross,
                  currency: res.latestValues.currency,
                  stock:
                    res.latestValues.stockOnHand !== null
                      ? String(res.latestValues.stockOnHand)
                      : "-",
                }),
                onApplyServer: () =>
                  state.applyServerVariantBaseline(variantId),
              };
            }}
            getRowSavedNotice={(variantId) =>
              state.variantResults[variantId]?.status === "UPDATED"
            }
            getRowValidationError={(variantId) => {
              const res = state.variantResults[variantId];
              return res?.status === "VALIDATION_ERROR"
                ? (res.error ?? t("validationErrorFallback"))
                : undefined;
            }}
            onRevertRow={state.revertVariantRow}
            onPasteColumn={(fieldId, startIdx, values, visibleRows) => {
              for (let offset = 0; offset < values.length; offset += 1) {
                const target = visibleRows[startIdx + offset];
                const val = values[offset];
                if (!target || val === undefined) break;
                if (
                  fieldId === "variantName" ||
                  fieldId === "sku" ||
                  fieldId === "ean" ||
                  fieldId === "vatRate" ||
                  fieldId === "priceGross" ||
                  fieldId === "purchasePriceGross" ||
                  fieldId === "stockQuantity" ||
                  fieldId === "safetyStock" ||
                  fieldId === "minStockAlert"
                ) {
                  state.updateVariantField(target.variantId, fieldId, val);
                }
              }
            }}
            emptyMessage={tBulk("noMatchingItems")}
          />

          {state.hasStockEdits ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
              <label
                htmlFor="bulk-edit-stock-reason"
                className="text-xs font-medium text-foreground"
              >
                {t("stockReasonLabel")}
              </label>
              <Input
                id="bulk-edit-stock-reason"
                value={state.stockReason}
                onChange={(e) => state.setStockReason(e.target.value)}
                placeholder={t("stockReasonPlaceholder")}
                className="h-9 max-w-md flex-1 text-sm"
              />
            </div>
          ) : null}
        </>
      )}
    </BulkEditShell>
  );
}
