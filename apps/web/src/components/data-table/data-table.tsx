"use client";

import { Fragment, type ReactNode } from "react";
import { flexRender, type Table as TanStackTable } from "@tanstack/react-table";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { isInteractiveEventTarget } from "./row-interaction";

export interface DataTableProps<TData> {
  readonly table: TanStackTable<TData>;
  readonly caption: string;
  readonly captionId: string;
  readonly className?: string;
  readonly expandedRowId?: string | null;
  readonly expandedRowIds?: ReadonlySet<string>;
  readonly getRowId?: (row: TData) => string;
  readonly onRowClick?: (row: TData) => void;
  readonly renderExpandedRow?: (row: TData) => ReactNode;
  readonly getExpandedPanelId?: (rowId: string) => string;
}

function getUtilityHeaderClass(columnId: string): string {
  if (columnId === "select") {
    return "h-10 w-10 min-w-10 max-w-10 px-3 text-xs font-medium text-muted-foreground";
  }
  if (columnId === "expand") {
    return "h-10 w-9 min-w-9 max-w-9 px-1 text-xs font-medium text-muted-foreground";
  }
  if (columnId === "actions") {
    return "md:sticky md:right-0 md:z-10 md:border-l md:border-border/50 md:shadow-[-6px_0_12px_-10px_rgba(0,0,0,0.18)] h-10 w-px whitespace-nowrap bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)] px-3 text-right text-xs font-medium text-muted-foreground";
  }
  return "h-10 px-3 text-xs font-medium text-muted-foreground";
}

function getUtilityCellClass(columnId: string): string {
  if (columnId === "select") {
    return "w-10 min-w-10 max-w-10 px-3 py-2.5";
  }
  if (columnId === "expand") {
    return "w-9 min-w-9 max-w-9 px-1 py-2.5";
  }
  if (columnId === "actions") {
    return "md:sticky md:right-0 md:z-10 md:border-l md:border-border/50 md:shadow-[-6px_0_12px_-10px_rgba(0,0,0,0.18)] w-px whitespace-nowrap bg-card group-hover/row:bg-[color-mix(in_oklab,var(--card),var(--muted)_50%)] group-data-[state=selected]/row:bg-muted group-data-[expanded=true]/row:bg-[color-mix(in_oklab,var(--card),var(--primary)_5%)] px-3 py-2.5 text-right";
  }
  return "px-3 py-2.5";
}

export function DataTable<TData>({
  table,
  caption,
  captionId,
  className,
  expandedRowId,
  expandedRowIds,
  getRowId,
  onRowClick,
  renderExpandedRow,
  getExpandedPanelId,
}: DataTableProps<TData>) {
  const rows = table.getRowModel().rows;
  const hasAnyExpanded = Boolean(
    renderExpandedRow &&
    (expandedRowId != null || (expandedRowIds && expandedRowIds.size > 0)),
  );

  return (
    <Table
      containerProps={{
        tabIndex: 0,
        role: "region",
        "aria-labelledby": captionId,
        className: cn(
          "min-w-0 max-w-full rounded-xl border bg-card shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        ),
      }}
    >
      <TableCaption id={captionId} className="sr-only">
        {caption}
      </TableCaption>
      <TableHeader className="bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)]">
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow
            key={headerGroup.id}
            className="bg-inherit hover:bg-inherit has-aria-expanded:bg-inherit"
          >
            {headerGroup.headers.map((header) => (
              <TableHead
                key={header.id}
                scope="col"
                className={getUtilityHeaderClass(header.column.id)}
              >
                {header.isPlaceholder
                  ? null
                  : flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const resolvedId = getRowId ? getRowId(row.original) : row.id;
          const isExpanded = Boolean(
            renderExpandedRow &&
            (expandedRowId === resolvedId || expandedRowIds?.has(resolvedId)),
          );
          const panelId = getExpandedPanelId
            ? getExpandedPanelId(resolvedId)
            : undefined;

          return (
            <Fragment key={row.id}>
              <TableRow
                className={cn(
                  "group/row transition-colors",
                  onRowClick && "cursor-pointer",
                  isExpanded
                    ? "border-l-2 border-l-primary bg-[color-mix(in_oklab,var(--card),var(--primary)_5%)] hover:bg-[color-mix(in_oklab,var(--card),var(--primary)_8%)] has-aria-expanded:bg-[color-mix(in_oklab,var(--card),var(--primary)_5%)] has-aria-expanded:hover:bg-[color-mix(in_oklab,var(--card),var(--primary)_8%)] dark:bg-[color-mix(in_oklab,var(--card),var(--primary)_7%)] dark:hover:bg-[color-mix(in_oklab,var(--card),var(--primary)_10%)] dark:has-aria-expanded:bg-[color-mix(in_oklab,var(--card),var(--primary)_7%)] dark:has-aria-expanded:hover:bg-[color-mix(in_oklab,var(--card),var(--primary)_10%)] data-[state=selected]:bg-muted"
                    : hasAnyExpanded
                      ? "bg-[color-mix(in_oklab,var(--card),var(--muted)_20%)] hover:bg-[color-mix(in_oklab,var(--card),var(--muted)_45%)] has-aria-expanded:bg-[color-mix(in_oklab,var(--card),var(--muted)_20%)] has-aria-expanded:hover:bg-[color-mix(in_oklab,var(--card),var(--muted)_45%)] data-[state=selected]:bg-muted"
                      : "bg-card hover:bg-[color-mix(in_oklab,var(--card),var(--muted)_50%)] has-aria-expanded:bg-[color-mix(in_oklab,var(--card),var(--muted)_50%)] data-[state=selected]:bg-muted",
                )}
                data-state={row.getIsSelected() ? "selected" : undefined}
                data-expanded={isExpanded ? "true" : undefined}
                onClick={
                  onRowClick
                    ? (event) => {
                        if (isInteractiveEventTarget(event)) {
                          return;
                        }
                        onRowClick(row.original);
                      }
                    : undefined
                }
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={getUtilityCellClass(cell.column.id)}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
              {isExpanded && renderExpandedRow ? (
                <TableRow
                  id={panelId}
                  className="border-b border-l-2 border-l-primary bg-[color-mix(in_oklab,var(--card),var(--muted)_15%)] hover:bg-[color-mix(in_oklab,var(--card),var(--muted)_15%)] has-aria-expanded:bg-[color-mix(in_oklab,var(--card),var(--muted)_15%)]"
                >
                  <TableCell
                    colSpan={row.getVisibleCells().length}
                    className="p-0"
                  >
                    {renderExpandedRow(row.original)}
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

export interface DataTableSkeletonProps {
  readonly rows?: number;
  readonly loadingLabel?: string;
}

export function DataTableSkeleton({
  rows = 6,
  loadingLabel,
}: DataTableSkeletonProps) {
  return (
    <div aria-busy="true" className="space-y-2 rounded-xl border bg-card p-3">
      {loadingLabel ? <span className="sr-only">{loadingLabel}</span> : null}
      <Skeleton className="h-8 w-full rounded-md" />
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-11 w-full rounded-md" />
      ))}
    </div>
  );
}
