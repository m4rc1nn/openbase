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

export interface DataTableProps<TData> {
  readonly table: TanStackTable<TData>;
  readonly caption: string;
  readonly captionId: string;
  readonly className?: string;
  readonly expandedRowIds?: ReadonlySet<string>;
  readonly getRowId?: (row: TData) => string;
  readonly renderExpandedRow?: (row: TData) => ReactNode;
}

export function DataTable<TData>({
  table,
  caption,
  captionId,
  className,
  expandedRowIds,
  getRowId,
  renderExpandedRow,
}: DataTableProps<TData>) {
  return (
    <Table
      containerProps={{
        tabIndex: 0,
        role: "region",
        "aria-labelledby": captionId,
        className: cn(
          "rounded-xl border bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        ),
      }}
    >
      <TableCaption id={captionId} className="sr-only">
        {caption}
      </TableCaption>
      <TableHeader className="bg-muted/40">
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id} className="hover:bg-transparent">
            {headerGroup.headers.map((header) => (
              <TableHead
                key={header.id}
                scope="col"
                className={
                  header.column.id === "actions"
                    ? "sticky right-0 w-[124px] bg-[color-mix(in_oklch,var(--card),var(--muted)_40%)] px-2.5 text-xs font-medium text-muted-foreground"
                    : "h-9 px-2.5 text-xs font-medium text-muted-foreground"
                }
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
        {table.getRowModel().rows.map((row) => {
          const resolvedId = getRowId ? getRowId(row.original) : row.id;
          const isExpanded = Boolean(
            renderExpandedRow && expandedRowIds?.has(resolvedId),
          );
          return (
            <Fragment key={row.id}>
              <TableRow
                className="group/row"
                data-state={row.getIsSelected() ? "selected" : undefined}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={
                      cell.column.id === "actions"
                        ? "sticky right-0 w-[124px] bg-card px-2.5 py-2 transition-colors group-hover/row:bg-[color-mix(in_oklch,var(--card),var(--muted)_50%)] group-data-[state=selected]/row:bg-muted"
                        : "px-2.5 py-2"
                    }
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
              {isExpanded && renderExpandedRow ? (
                <TableRow className="bg-muted/20 hover:bg-muted/20">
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
