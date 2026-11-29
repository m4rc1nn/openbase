"use client";

import { useCallback, useMemo, useState } from "react";
import type {
  ColumnDef,
  OnChangeFn,
  RowSelectionState,
} from "@tanstack/react-table";
import { Checkbox } from "@/components/ui/checkbox";

export interface UseEntitySelectionResult {
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly selectedIds: readonly string[];
  readonly selectedCount: number;
  readonly clearSelection: () => void;
}

/**
 * Manages entity-ID keyed row selection with an explicit operational contract:
 * - Clears selection automatically whenever the effective filter set (`filtersKey`) changes
 *   so operators never mutate records outside the active filtered view.
 * - Preserves selected entity UUIDs as additional pages are loaded under the same `filtersKey`.
 */
export function useEntitySelection(
  filtersKey: string,
): UseEntitySelectionResult {
  const [selectionState, setSelectionState] = useState<{
    readonly filtersKey: string;
    readonly selection: RowSelectionState;
  }>({ filtersKey, selection: {} });

  const rowSelection = useMemo(
    () =>
      selectionState.filtersKey === filtersKey ? selectionState.selection : {},
    [filtersKey, selectionState],
  );

  const onRowSelectionChange = useCallback<OnChangeFn<RowSelectionState>>(
    (updater) => {
      setSelectionState((prev) => {
        const baseSelection =
          prev.filtersKey === filtersKey ? prev.selection : {};
        const nextSelection =
          typeof updater === "function" ? updater(baseSelection) : updater;
        return { filtersKey, selection: nextSelection };
      });
    },
    [filtersKey],
  );

  const clearSelection = useCallback(() => {
    setSelectionState({ filtersKey, selection: {} });
  }, [filtersKey]);

  const selectedIds = useMemo(
    () =>
      Object.entries(rowSelection)
        .filter(([, selected]) => Boolean(selected))
        .map(([id]) => id),
    [rowSelection],
  );

  return {
    rowSelection,
    onRowSelectionChange,
    selectedIds,
    selectedCount: selectedIds.length,
    clearSelection,
  };
}

export interface SelectionColumnOptions<TData> {
  readonly selectAllAriaLabel: string;
  readonly getRowAriaLabel: (row: TData) => string;
}

/**
 * Creates the standard leftmost TanStack Table v8 checkbox column with
 * master indeterminate state and accessible per-row labels.
 */
export function createSelectionColumn<TData extends { readonly id: string }>({
  selectAllAriaLabel,
  getRowAriaLabel,
}: SelectionColumnOptions<TData>): ColumnDef<TData, unknown> {
  return {
    id: "select",
    enableHiding: false,
    enableSorting: false,
    header: ({ table }) => (
      <Checkbox
        checked={table.getIsAllRowsSelected()}
        indeterminate={
          table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
        }
        onCheckedChange={(checked) => {
          table.toggleAllRowsSelected(Boolean(checked));
        }}
        aria-label={selectAllAriaLabel}
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(checked) => {
          row.toggleSelected(Boolean(checked));
        }}
        aria-label={getRowAriaLabel(row.original)}
      />
    ),
  };
}
