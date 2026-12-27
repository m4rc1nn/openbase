"use client";

import type { ReactNode } from "react";
import { Loader2, Save } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataTableSkeleton } from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { EmptyState } from "@/components/openbase/empty-state";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { StickyActionBar } from "@/components/openbase/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function BulkEditPageFallback() {
  return (
    <div aria-busy="true" className="space-y-4">
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}

export interface BulkEditShellProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly backHref: string;
  readonly backLabel: string;
  readonly hasSelection: boolean;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly isLoading: boolean;
  readonly loadingLabel: string;
  readonly previewError: Error | null;
  readonly previewErrorTitle: string;
  readonly saveError: Error | null;
  readonly saveErrorTitle: string;
  readonly totalSaveCount: number;
  readonly canSave: boolean;
  readonly isSaving: boolean;
  readonly savingProgress?: {
    readonly completed: number;
    readonly total: number;
  } | null;
  readonly onRequestSave: () => void;
  readonly confirmOpen: boolean;
  readonly onConfirmOpenChange: (open: boolean) => void;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmSubmitLabel: string;
  readonly confirmChildren?: ReactNode;
  readonly onConfirmSave: () => void;
  readonly children: ReactNode;
}

export function BulkEditShell({
  title,
  subtitle,
  backHref,
  backLabel,
  hasSelection,
  emptyTitle,
  emptyDescription,
  isLoading,
  loadingLabel,
  previewError,
  previewErrorTitle,
  saveError,
  saveErrorTitle,
  totalSaveCount,
  canSave,
  isSaving,
  savingProgress,
  onRequestSave,
  confirmOpen,
  onConfirmOpenChange,
  confirmTitle,
  confirmDescription,
  confirmSubmitLabel,
  confirmChildren,
  onConfirmSave,
  children,
}: BulkEditShellProps) {
  const tBulk = useTranslations("bulkEdit");

  const saveAction = hasSelection ? (
    <Button
      type="button"
      size="sm"
      disabled={!canSave || isSaving}
      onClick={onRequestSave}
    >
      {isSaving ? (
        <>
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
          <span>
            {savingProgress
              ? tBulk("savingProgress", {
                  completed: savingProgress.completed,
                  total: savingProgress.total,
                })
              : tBulk("saving")}
          </span>
        </>
      ) : (
        <>
          <Save aria-hidden="true" className="size-3.5" />
          <span>{tBulk("saveChanges", { count: totalSaveCount })}</span>
        </>
      )}
    </Button>
  ) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        backHref={backHref}
        backLabel={backLabel}
        title={title}
        description={subtitle}
      />

      {!hasSelection ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <>
          {previewError ? (
            <ProblemAlert
              error={previewError}
              showIcon
              title={previewErrorTitle}
            />
          ) : null}

          {saveError ? (
            <ProblemAlert error={saveError} showIcon title={saveErrorTitle} />
          ) : null}

          {isLoading ? (
            <DataTableSkeleton loadingLabel={loadingLabel} />
          ) : (
            <>
              {children}
              <StickyActionBar
                ariaLabel={title}
                summary={
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {tBulk("dirtySummary", { count: totalSaveCount })}
                  </span>
                }
                primaryActions={saveAction}
              />
            </>
          )}

          <ConfirmActionDialog
            open={confirmOpen}
            onOpenChange={onConfirmOpenChange}
            tone="default"
            title={confirmTitle}
            description={confirmDescription}
            confirmLabel={confirmSubmitLabel}
            pendingLabel={tBulk("saving")}
            errorTitle={saveErrorTitle}
            isPending={isSaving}
            error={saveError}
            onConfirm={onConfirmSave}
          >
            {confirmChildren}
          </ConfirmActionDialog>
        </>
      )}
    </div>
  );
}
