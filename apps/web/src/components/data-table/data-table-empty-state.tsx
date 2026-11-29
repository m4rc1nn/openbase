"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import { Button } from "@/components/ui/button";

export interface DataTableEmptyStateProps {
  readonly icon?: ReactNode;
  readonly hasActiveFilters: boolean;
  readonly initialTitle: string;
  readonly initialDescription: string;
  readonly initialAction?: ReactNode;
  readonly filteredTitle?: string;
  readonly filteredDescription?: string;
  readonly onClearFilters?: () => void;
}

export function DataTableEmptyState({
  icon,
  hasActiveFilters,
  initialTitle,
  initialDescription,
  initialAction,
  filteredTitle,
  filteredDescription,
  onClearFilters,
}: DataTableEmptyStateProps) {
  const t = useTranslations("dataTable");

  if (hasActiveFilters) {
    return (
      <EmptyState
        icon={icon}
        title={filteredTitle ?? t("filteredEmptyTitle")}
        description={filteredDescription ?? t("filteredEmptyDescription")}
        action={
          onClearFilters ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClearFilters}
            >
              {t("clearFilters")}
            </Button>
          ) : null
        }
      />
    );
  }

  return (
    <EmptyState
      icon={icon}
      title={initialTitle}
      description={initialDescription}
      action={initialAction}
    />
  );
}
