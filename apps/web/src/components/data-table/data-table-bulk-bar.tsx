"use client";

import type { ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface BulkOperationItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly variant?: "default" | "destructive";
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly hidden?: boolean;
  readonly onSelect: () => void;
}

export interface BulkOperationGroup {
  readonly id: string;
  readonly label?: string;
  readonly items: readonly BulkOperationItem[];
}

export interface DataTableBulkBarProps {
  readonly selectedCount: number;
  readonly loadedCount: number;
  readonly isPending?: boolean;
  readonly regionLabel?: string;
  readonly onClearSelection: () => void;
  readonly primaryActions?: ReactNode;
  readonly operationGroups?: readonly BulkOperationGroup[];
  readonly operationsLabel?: string;
  readonly notice?: ReactNode;
  readonly className?: string;
}

/**
 * Sticky bottom bulk-operations bar reused across operational tables.
 * Explicitly shows "X selected (of Y loaded)" so operators never confuse
 * loaded-row selection with all database records matching a filter.
 */
export function DataTableBulkBar({
  selectedCount,
  loadedCount,
  isPending = false,
  regionLabel,
  onClearSelection,
  primaryActions,
  operationGroups = [],
  operationsLabel,
  notice,
  className,
}: DataTableBulkBarProps) {
  const t = useTranslations("dataTable");

  if (selectedCount === 0) {
    return null;
  }

  const visibleGroups = operationGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.hidden),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div
      role="region"
      aria-label={regionLabel ?? t("bulkRegionLabel")}
      className={cn(
        "sticky bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/95 px-3 py-2 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:bottom-4 sm:gap-3 sm:px-4 sm:py-2.5",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          aria-live="polite"
          className="text-sm font-medium text-foreground tabular-nums"
        >
          {t("selectedOfLoaded", {
            selected: selectedCount,
            loaded: loadedCount,
          })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClearSelection}
          disabled={isPending}
        >
          <X aria-hidden="true" className="size-3.5" />
          <span>{t("clearSelection")}</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {notice}
        {primaryActions}
        {visibleGroups.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                />
              }
            >
              <span>{operationsLabel ?? t("operations")}</span>
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="min-w-52">
              {visibleGroups.map((group, groupIndex) => (
                <div key={group.id}>
                  {groupIndex > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuGroup>
                    {group.label ? (
                      <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                    ) : null}
                    {group.items.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        variant={item.variant ?? "default"}
                        disabled={item.disabled || isPending}
                        title={item.disabled ? item.disabledReason : undefined}
                        onClick={item.onSelect}
                      >
                        {item.icon}
                        <span className="flex flex-col">
                          <span>{item.label}</span>
                          {item.disabled && item.disabledReason ? (
                            <span className="text-[11px] font-normal text-muted-foreground">
                              {item.disabledReason}
                            </span>
                          ) : null}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}
