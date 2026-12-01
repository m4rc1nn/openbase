"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ExpandColumnOptions<TData> {
  readonly isRowExpanded: (row: TData) => boolean;
  readonly onToggleExpand: (row: TData) => void;
  readonly getAriaLabel: (row: TData, expanded: boolean) => string;
  readonly getControlsId?: (row: TData) => string;
  readonly headerLabel?: string;
}

/**
 * Shared accessible left-edge expand/collapse column for DataTable.
 * Uses a 32x32 (`size-8`) semantic button with `aria-expanded` and stops
 * propagation so clicking the chevron does not double-trigger `onRowClick`.
 */
export function createExpandColumn<TData>({
  isRowExpanded,
  onToggleExpand,
  getAriaLabel,
  getControlsId,
  headerLabel = "Expand row",
}: ExpandColumnOptions<TData>): ColumnDef<TData, unknown> {
  return {
    id: "expand",
    enableHiding: false,
    enableSorting: false,
    header: () => <span className="sr-only">{headerLabel}</span>,
    cell: ({ row }) => {
      const item = row.original;
      const expanded = isRowExpanded(item);
      const controlsId = getControlsId ? getControlsId(item) : undefined;

      return (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={controlsId}
          aria-label={getAriaLabel(item, expanded)}
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpand(item);
          }}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-4 transition-transform motion-reduce:transition-none",
              expanded && "rotate-90 text-foreground",
            )}
          />
        </button>
      );
    },
  };
}
