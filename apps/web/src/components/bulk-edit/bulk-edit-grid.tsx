"use client";

import { useCallback, type ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  StatusBadge,
  type StatusTone,
} from "@/components/openbase/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { parseVerticalClipboard } from "./clipboard";
import type { BulkEditFieldDef, BulkEditRowConflict } from "./types";

export interface BulkEditItemIdentity {
  readonly title: string;
  readonly eyebrow?: string;
  readonly subtitle?: string;
  readonly imageUrl?: string | null;
  readonly statusLabel?: string;
  readonly statusTone?: StatusTone;
  readonly extraBadge?: ReactNode;
}

export interface BulkEditGridProps<TRow, TDraft> {
  readonly rows: readonly TRow[];
  readonly getRowId: (row: TRow) => string;
  readonly getIdentity: (row: TRow) => BulkEditItemIdentity;
  readonly fields: readonly BulkEditFieldDef<TRow, TDraft>[];
  readonly activeFieldIds: readonly string[];
  readonly getDraft: (row: TRow) => TDraft;
  readonly isRowDirty: (row: TRow) => boolean;
  readonly getRowConflict?: (rowId: string) => BulkEditRowConflict | undefined;
  readonly getRowSavedNotice?: (rowId: string) => boolean;
  readonly getRowValidationError?: (rowId: string) => string | undefined;
  readonly onRevertRow: (rowId: string) => void;
  readonly onPasteColumn?: (
    fieldId: string,
    startRowIndex: number,
    values: readonly string[],
    visibleRows: readonly TRow[],
  ) => void;
  readonly emptyMessage?: string;
  readonly itemColumnLabel?: string;
  readonly searchValue?: string;
  readonly onSearchChange?: (value: string) => void;
  readonly searchPlaceholder?: string;
  readonly totalRowCount?: number;
}

export function BulkEditGrid<TRow, TDraft>({
  rows,
  getRowId,
  getIdentity,
  fields,
  activeFieldIds,
  getDraft,
  isRowDirty,
  getRowConflict,
  getRowSavedNotice,
  getRowValidationError,
  onRevertRow,
  onPasteColumn,
  emptyMessage,
  itemColumnLabel,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  totalRowCount,
}: BulkEditGridProps<TRow, TDraft>) {
  const t = useTranslations("bulkEdit");
  const isMobile = useIsMobile();

  const activeSet = new Set(activeFieldIds);
  const visibleFields = fields.filter(
    (field) => !field.hidden && activeSet.has(field.id),
  );
  const hasPasteableField = visibleFields.some((field) => field.supportsPaste);

  const handleCellKeyDown = useCallback(
    (
      event: React.KeyboardEvent<HTMLElement>,
      fieldId: string,
      rowIndex: number,
    ) => {
      if (
        event.key !== "Enter" &&
        event.key !== "ArrowDown" &&
        event.key !== "ArrowUp"
      ) {
        return;
      }
      if (event.currentTarget.tagName === "TEXTAREA" && event.key === "Enter") {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
      }
      const nextIndex = event.key === "ArrowUp" ? rowIndex - 1 : rowIndex + 1;
      const nextTarget = document.querySelector<HTMLElement>(
        `[data-bulk-col="${fieldId}"][data-bulk-row-idx="${nextIndex}"]`,
      );
      if (nextTarget) {
        event.preventDefault();
        nextTarget.focus();
      }
    },
    [],
  );

  const handleCellPaste = useCallback(
    (
      event: React.ClipboardEvent<HTMLElement>,
      field: BulkEditFieldDef<TRow, TDraft>,
      rowIndex: number,
    ) => {
      if (!field.supportsPaste || !onPasteColumn) {
        return;
      }
      const text = event.clipboardData.getData("text/plain");
      const values = parseVerticalClipboard(text);
      if (values.length <= 1) {
        return;
      }
      event.preventDefault();
      onPasteColumn(field.id, rowIndex, values, rows);
    },
    [onPasteColumn, rows],
  );

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      {onSearchChange || hasPasteableField ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-[color-mix(in_oklab,var(--card),var(--muted)_25%)] px-4 py-2.5">
          {onSearchChange ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-0 w-full sm:w-80">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  value={searchValue ?? ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder ?? t("filterItemsPlaceholder")}
                  aria-label={searchPlaceholder ?? t("filterItemsPlaceholder")}
                  className={cn(
                    "h-9 bg-background text-xs",
                    searchValue ? "pr-7 pl-8" : "pl-8",
                  )}
                />
                {searchValue ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("clearSearch")}
                    onClick={() => onSearchChange("")}
                    className="absolute top-1/2 right-1 -translate-y-1/2"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </Button>
                ) : null}
              </div>
              {searchValue?.trim() && totalRowCount !== undefined ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("showingFiltered", {
                    shown: rows.length,
                    total: totalRowCount,
                  })}
                </span>
              ) : null}
            </div>
          ) : (
            <div />
          )}

          {hasPasteableField ? (
            <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:inline-flex">
              <ClipboardPaste
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span>{t("pasteTip")}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          {emptyMessage ?? t("noMatchingItems")}
        </div>
      ) : isMobile ? (
        <div
          role="region"
          aria-label={t("gridRegionLabel")}
          className="divide-y"
        >
          {rows.map((row, rowIndex) => {
            const rowId = getRowId(row);
            const identity = getIdentity(row);
            const draft = getDraft(row);
            const dirty = isRowDirty(row);
            const conflict = getRowConflict?.(rowId);
            const savedNotice = getRowSavedNotice?.(rowId) ?? false;
            const rowError = getRowValidationError?.(rowId);

            return (
              <article
                key={rowId}
                className={cn(
                  "p-3.5 transition-colors",
                  rows.length > 50 &&
                    "[content-visibility:auto] [contain-intrinsic-size:auto_180px]",
                  dirty && "bg-primary/[0.03]",
                  conflict && "bg-amber-500/8",
                  rowError && !conflict && "bg-destructive/5",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <EntityThumbnail
                      src={identity.imageUrl}
                      alt={identity.title}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      {identity.eyebrow ? (
                        <div className="truncate text-xs text-muted-foreground">
                          {identity.eyebrow}
                        </div>
                      ) : null}
                      <div className="break-words text-sm font-medium text-foreground">
                        {identity.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {identity.subtitle ? (
                          <span className="font-mono text-xs text-muted-foreground">
                            {identity.subtitle}
                          </span>
                        ) : null}
                        {identity.statusLabel ? (
                          <StatusBadge
                            tone={identity.statusTone ?? "neutral"}
                            label={identity.statusLabel}
                          />
                        ) : null}
                        {identity.extraBadge}
                      </div>
                    </div>
                  </div>

                  {dirty ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => onRevertRow(rowId)}
                      aria-label={t("revertRowAria", {
                        title: identity.title,
                      })}
                      title={t("revertRow")}
                      className="shrink-0"
                    >
                      <RotateCcw aria-hidden="true" className="size-3.5" />
                    </Button>
                  ) : null}
                </div>

                {conflict ? (
                  <div className="mt-2.5 space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-300">
                      <AlertTriangle
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                      />
                      <span>{conflict.message}</span>
                    </div>
                    <p className="text-muted-foreground">
                      {conflict.serverSummary}
                    </p>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={conflict.onApplyServer}
                    >
                      {t("applyServerBaseline")}
                    </Button>
                  </div>
                ) : null}

                {rowError ? (
                  <p className="mt-2 text-xs font-medium text-destructive">
                    {rowError}
                  </p>
                ) : null}

                {savedNotice && !dirty && !conflict && !rowError ? (
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 aria-hidden="true" className="size-3.5" />
                    <span>{t("rowSaved")}</span>
                  </span>
                ) : null}

                {visibleFields.length > 0 ? (
                  <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
                    {visibleFields.map((field) => {
                      const fieldDirty = field.isFieldDirty(draft, row);
                      const fieldError = field.getFieldError?.(rowId);
                      return (
                        <div key={field.id} className="space-y-1">
                          <div className="text-xs font-medium text-muted-foreground">
                            {field.label}
                          </div>
                          {field.renderCell({
                            row,
                            rowId,
                            rowIndex,
                            draft,
                            isDirty: fieldDirty,
                            errorMessage: fieldError,
                            onKeyDown: (event) =>
                              handleCellKeyDown(event, field.id, rowIndex),
                            onPaste: (event) =>
                              handleCellPaste(event, field, rowIndex),
                          })}
                          {fieldError ? (
                            <p className="text-xs text-destructive">
                              {fieldError}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <Table
          containerProps={{
            tabIndex: 0,
            role: "region",
            "aria-label": t("gridRegionLabel"),
            className: "max-h-[calc(100dvh-16rem)] overflow-auto",
          }}
        >
          <TableHeader className="sticky top-0 z-20 bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)]">
            <TableRow>
              <TableHead className="sticky left-0 z-30 min-w-56 max-w-xs whitespace-normal border-r border-border/50 bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)] px-4 py-3 text-xs font-medium text-muted-foreground sm:min-w-64">
                {itemColumnLabel ?? t("itemColumn")}
              </TableHead>
              {visibleFields.map((field) => (
                <TableHead
                  key={field.id}
                  className={cn(
                    "px-3 py-3 text-xs font-medium text-muted-foreground",
                    field.widthClass,
                  )}
                >
                  <span>{field.label}</span>
                </TableHead>
              ))}
              <TableHead className="w-12 px-2 py-3 text-right text-xs font-medium text-muted-foreground">
                <span className="sr-only">{t("rowActionsColumn")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {rows.map((row, rowIndex) => {
              const rowId = getRowId(row);
              const identity = getIdentity(row);
              const draft = getDraft(row);
              const dirty = isRowDirty(row);
              const conflict = getRowConflict?.(rowId);
              const savedNotice = getRowSavedNotice?.(rowId) ?? false;
              const rowError = getRowValidationError?.(rowId);

              return (
                <TableRow
                  key={rowId}
                  className={cn(
                    "align-top transition-colors",
                    rows.length > 50 &&
                      "[content-visibility:auto] [contain-intrinsic-size:auto_76px]",
                    dirty && "bg-primary/[0.03]",
                    conflict && "bg-amber-500/8",
                    rowError && !conflict && "bg-destructive/5",
                  )}
                >
                  <TableCell
                    className={cn(
                      "sticky left-0 z-10 max-w-xs whitespace-normal border-r border-border/50 px-4 py-3",
                      conflict
                        ? "bg-[color-mix(in_oklab,var(--card),rgb(245_158_11)_8%)]"
                        : rowError
                          ? "bg-[color-mix(in_oklab,var(--card),var(--destructive)_5%)]"
                          : dirty
                            ? "bg-[color-mix(in_oklab,var(--card),var(--primary)_3%)]"
                            : "bg-card",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <EntityThumbnail
                        src={identity.imageUrl}
                        alt={identity.title}
                        size="sm"
                      />
                      <div className="min-w-0 space-y-1">
                        {identity.eyebrow ? (
                          <div className="truncate text-xs text-muted-foreground">
                            {identity.eyebrow}
                          </div>
                        ) : null}
                        <div className="break-words text-sm font-medium text-foreground">
                          {identity.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {identity.subtitle ? (
                            <span className="font-mono text-xs text-muted-foreground">
                              {identity.subtitle}
                            </span>
                          ) : null}
                          {identity.statusLabel ? (
                            <StatusBadge
                              tone={identity.statusTone ?? "neutral"}
                              label={identity.statusLabel}
                            />
                          ) : null}
                          {identity.extraBadge}
                        </div>

                        {conflict ? (
                          <div className="mt-1.5 space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                            <div className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-300">
                              <AlertTriangle
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                              <span>{conflict.message}</span>
                            </div>
                            <p className="text-muted-foreground">
                              {conflict.serverSummary}
                            </p>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={conflict.onApplyServer}
                            >
                              {t("applyServerBaseline")}
                            </Button>
                          </div>
                        ) : null}

                        {rowError ? (
                          <p className="mt-1 text-xs font-medium text-destructive">
                            {rowError}
                          </p>
                        ) : null}

                        {savedNotice && !dirty && !conflict && !rowError ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-3.5"
                            />
                            <span>{t("rowSaved")}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>

                  {visibleFields.map((field) => {
                    const fieldDirty = field.isFieldDirty(draft, row);
                    const fieldError = field.getFieldError?.(rowId);
                    return (
                      <TableCell
                        key={field.id}
                        className={cn("px-3 py-3", field.widthClass)}
                      >
                        {field.renderCell({
                          row,
                          rowId,
                          rowIndex,
                          draft,
                          isDirty: fieldDirty,
                          errorMessage: fieldError,
                          onKeyDown: (event) =>
                            handleCellKeyDown(event, field.id, rowIndex),
                          onPaste: (event) =>
                            handleCellPaste(event, field, rowIndex),
                        })}
                        {fieldError ? (
                          <p className="mt-1 text-xs text-destructive">
                            {fieldError}
                          </p>
                        ) : null}
                      </TableCell>
                    );
                  })}

                  <TableCell className="w-12 px-2 py-3 text-right">
                    {dirty ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => onRevertRow(rowId)}
                        aria-label={t("revertRowAria", {
                          title: identity.title,
                        })}
                        title={t("revertRow")}
                      >
                        <RotateCcw aria-hidden="true" className="size-3.5" />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
