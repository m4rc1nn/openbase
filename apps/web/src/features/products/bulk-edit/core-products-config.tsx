import {
  ProductStatus,
  type BulkEditCoreProductLatestValues,
  type BulkEditCoreProductPreviewRow,
} from "@openbase/contracts";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { BulkEditFieldDef } from "@/components/bulk-edit";

export interface CoreProductDraft {
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly status: ProductStatus;
}

export interface CoreProductValidationErrors {
  readonly name?: "nameInvalid";
  readonly category?: "categoryTooLong";
  readonly description?: "descriptionTooLong";
}

export const DEFAULT_CORE_PRODUCT_FIELDS = ["name"] as const;

export function coreRowToDraft(
  row: BulkEditCoreProductPreviewRow,
): CoreProductDraft {
  return {
    name: row.name,
    category: row.category ?? "",
    description: row.description ?? "",
    status: row.status,
  };
}

export function isCoreFieldDirty(
  field: keyof CoreProductDraft,
  draft: CoreProductDraft,
  baseline: BulkEditCoreProductPreviewRow,
): boolean {
  const base = coreRowToDraft(baseline);
  if (field === "status") {
    return draft.status !== base.status;
  }
  return draft[field].trim() !== base[field].trim();
}

export function isCoreRowDirty(
  draft: CoreProductDraft,
  baseline: BulkEditCoreProductPreviewRow,
  activeFields?: readonly string[],
): boolean {
  const active = activeFields ? new Set(activeFields) : null;
  const checks: (keyof CoreProductDraft)[] = [
    "name",
    "category",
    "description",
    "status",
  ];
  return checks.some(
    (field) =>
      (!active || active.has(field)) &&
      isCoreFieldDirty(field, draft, baseline),
  );
}

export function resetCoreDraftField(
  draft: CoreProductDraft,
  baseline: BulkEditCoreProductPreviewRow,
  fieldId: string,
): CoreProductDraft {
  const base = coreRowToDraft(baseline);
  switch (fieldId) {
    case "name":
      return { ...draft, name: base.name };
    case "category":
      return { ...draft, category: base.category };
    case "description":
      return { ...draft, description: base.description };
    case "status":
      return { ...draft, status: base.status };
    default:
      return draft;
  }
}

export function validateCoreDraft(
  draft: CoreProductDraft,
  activeFields?: readonly string[],
): CoreProductValidationErrors {
  const active = activeFields ? new Set(activeFields) : null;
  const errors: {
    name?: "nameInvalid";
    category?: "categoryTooLong";
    description?: "descriptionTooLong";
  } = {};

  if (!active || active.has("name")) {
    const trimmedName = draft.name.trim();
    if (trimmedName.length === 0 || trimmedName.length > 255) {
      errors.name = "nameInvalid";
    }
  }
  if (
    (!active || active.has("category")) &&
    draft.category.trim().length > 120
  ) {
    errors.category = "categoryTooLong";
  }
  if (
    (!active || active.has("description")) &&
    draft.description.trim().length > 4000
  ) {
    errors.description = "descriptionTooLong";
  }

  return errors;
}

export function applyCoreLatestBaseline(
  row: BulkEditCoreProductPreviewRow,
  latest: BulkEditCoreProductLatestValues,
): BulkEditCoreProductPreviewRow {
  return {
    ...row,
    name: latest.name,
    category: latest.category,
    description: latest.description,
    status: latest.status,
    updatedAt: latest.updatedAt,
    singleVariantName:
      latest.singleVariantName !== undefined
        ? latest.singleVariantName
        : row.singleVariantName,
    singleVariantUpdatedAt:
      latest.singleVariantUpdatedAt !== undefined
        ? latest.singleVariantUpdatedAt
        : row.singleVariantUpdatedAt,
  };
}

export interface CreateCoreProductFieldsOptions {
  readonly canEditCatalog: boolean;
  readonly onUpdateField: <K extends keyof CoreProductDraft>(
    productId: string,
    field: K,
    value: CoreProductDraft[K],
  ) => void;
  readonly getValidationError: (
    productId: string,
    field: keyof CoreProductValidationErrors,
  ) => string | undefined;
  readonly labels: {
    readonly name: string;
    readonly category: string;
    readonly description: string;
    readonly status: string;
    readonly statusActive: string;
    readonly statusArchived: string;
    readonly categoryPlaceholder: string;
    readonly descriptionPlaceholder: string;
  };
}

export function createCoreProductFields({
  canEditCatalog,
  onUpdateField,
  getValidationError,
  labels,
}: CreateCoreProductFieldsOptions): readonly BulkEditFieldDef<
  BulkEditCoreProductPreviewRow,
  CoreProductDraft
>[] {
  return [
    {
      id: "name",
      label: labels.name,
      widthClass: "min-w-72",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) => isCoreFieldDirty("name", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "name"),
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
          aria-label={`${row.name} ${labels.name}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="name"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "name", e.target.value)}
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
      id: "category",
      label: labels.category,
      widthClass: "min-w-48",
      readOnly: !canEditCatalog,
      supportsPaste: true,
      isFieldDirty: (draft, row) => isCoreFieldDirty("category", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "category"),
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
          value={draft.category}
          placeholder={labels.categoryPlaceholder}
          disabled={!canEditCatalog}
          aria-label={`${row.name} ${labels.category}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="category"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "category", e.target.value)}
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
      id: "description",
      label: labels.description,
      widthClass: "min-w-72",
      readOnly: !canEditCatalog,
      supportsPaste: false,
      isFieldDirty: (draft, row) => isCoreFieldDirty("description", draft, row),
      getFieldError: (rowId) => getValidationError(rowId, "description"),
      renderCell: ({
        row,
        rowId,
        rowIndex,
        draft,
        isDirty,
        errorMessage,
        onKeyDown,
      }) => (
        <textarea
          value={draft.description}
          placeholder={labels.descriptionPlaceholder}
          disabled={!canEditCatalog}
          rows={2}
          aria-label={`${row.name} ${labels.description}`}
          aria-invalid={Boolean(errorMessage)}
          data-bulk-col="description"
          data-bulk-row-idx={rowIndex}
          onChange={(e) => onUpdateField(rowId, "description", e.target.value)}
          onKeyDown={onKeyDown}
          className={cn(
            "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            isDirty && "border-primary/70 ring-1 ring-primary/20",
            errorMessage && "border-destructive",
          )}
        />
      ),
    },
    {
      id: "status",
      label: labels.status,
      widthClass: "min-w-40",
      readOnly: !canEditCatalog,
      supportsPaste: false,
      isFieldDirty: (draft, row) => isCoreFieldDirty("status", draft, row),
      renderCell: ({ row, rowId, draft, isDirty }) => (
        <Select
          value={draft.status}
          disabled={!canEditCatalog}
          onValueChange={(next) => {
            if (!next) return;
            onUpdateField(
              rowId,
              "status",
              next === ProductStatus.ARCHIVED
                ? ProductStatus.ARCHIVED
                : ProductStatus.ACTIVE,
            );
          }}
        >
          <SelectTrigger
            aria-label={`${row.name} ${labels.status}`}
            className={cn(
              "h-9 text-sm",
              isDirty && "border-primary/70 ring-1 ring-primary/20",
            )}
          >
            <SelectValue>
              {draft.status === ProductStatus.ARCHIVED
                ? labels.statusArchived
                : labels.statusActive}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ProductStatus.ACTIVE}>
              {labels.statusActive}
            </SelectItem>
            <SelectItem value={ProductStatus.ARCHIVED}>
              {labels.statusArchived}
            </SelectItem>
          </SelectContent>
        </Select>
      ),
    },
  ];
}
