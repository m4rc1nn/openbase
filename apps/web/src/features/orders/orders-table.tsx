"use client";

import { useMemo } from "react";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
  type OnChangeFn,
  type RowSelectionState,
} from "@tanstack/react-table";
import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import { Eye, Loader2, MoreHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  StatusBadge,
  mapOrderStatusTone,
  mapPaymentStatusTone,
} from "@/components/openbase/status-badge";
import { formatMoney, formatTimestamp } from "@/lib/formatters";

const columnHelper = createColumnHelper<OrderSummary>();

export interface OrdersTableProps {
  readonly orders: readonly OrderSummary[];
  readonly integrationNames: ReadonlyMap<string, string>;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrdersTable({
  orders,
  integrationNames,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onOpenOrder,
  onRequestStatusTransition,
}: OrdersTableProps) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const data = useMemo(() => [...orders], [orders]);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllRowsSelected()}
            indeterminate={
              table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
            }
            onCheckedChange={(checked) => {
              table.toggleAllRowsSelected(Boolean(checked));
            }}
            aria-label={t("table.selectAll")}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(checked) => {
              row.toggleSelected(Boolean(checked));
            }}
            aria-label={t("table.selectOrder", {
              externalOrderId: row.original.externalOrderId,
            })}
          />
        ),
      }),
      columnHelper.accessor("externalOrderId", {
        header: t("table.columns.order"),
        cell: ({ row }) => {
          const order = row.original;
          const integrationName = integrationNames.get(order.integrationId);
          return (
            <div className="min-w-0 max-w-52">
              <button
                type="button"
                translate="no"
                onClick={() => onOpenOrder(order.id)}
                className="block max-w-full truncate text-left font-mono text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {order.externalOrderId}
              </button>
              {integrationName ? (
                <span className="block truncate text-xs text-muted-foreground">
                  {integrationName}
                </span>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.accessor("customerName", {
        header: t("table.columns.customer"),
        cell: ({ row }) => {
          const order = row.original;
          return (
            <div className="min-w-0 max-w-56">
              <div className="truncate font-medium text-foreground">
                {order.customerName}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {order.customerEmail}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("status", {
        header: t("table.columns.status"),
        cell: ({ getValue }) => {
          const status = getValue();
          return (
            <StatusBadge
              label={t(`status.${status}`)}
              tone={mapOrderStatusTone(status)}
            />
          );
        },
      }),
      columnHelper.accessor("paymentStatus", {
        header: t("table.columns.payment"),
        cell: ({ getValue }) => {
          const paymentStatus = getValue();
          return (
            <StatusBadge
              label={t(`paymentStatus.${paymentStatus}`)}
              tone={mapPaymentStatusTone(paymentStatus)}
            />
          );
        },
      }),
      columnHelper.accessor("totalGross", {
        header: () => (
          <span className="block text-right">{t("table.columns.total")}</span>
        ),
        cell: ({ row }) => (
          <div className="text-right font-medium tabular-nums">
            {formatMoney(
              row.original.totalGross,
              row.original.currency,
              locale,
            )}
          </div>
        ),
      }),
      columnHelper.accessor("createdAt", {
        header: t("table.columns.created"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatTimestamp(
              row.original.externalCreatedAt ?? row.original.createdAt,
              locale,
            )}
          </span>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => (
          <span className="sr-only">{t("table.columns.actions")}</span>
        ),
        cell: ({ row }) => {
          const order = row.original;
          const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];

          return (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="min-h-8 min-w-8"
                      aria-label={t("table.actionsForOrder", {
                        externalOrderId: order.externalOrderId,
                      })}
                    />
                  }
                >
                  <MoreHorizontal aria-hidden="true" className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  <DropdownMenuItem onClick={() => onOpenOrder(order.id)}>
                    <Eye aria-hidden="true" className="size-4" />
                    <span>{t("table.viewDetails")}</span>
                  </DropdownMenuItem>
                  {allowedNext.length > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>
                          {t("table.changeStatus")}
                        </DropdownMenuLabel>
                        {allowedNext.map((nextStatus) => {
                          const isDestructive =
                            nextStatus === OrderStatus.CANCELLED ||
                            nextStatus === OrderStatus.RETURNED;
                          return (
                            <DropdownMenuItem
                              key={nextStatus}
                              variant={
                                isDestructive ? "destructive" : "default"
                              }
                              onClick={() =>
                                onRequestStatusTransition(order, nextStatus)
                              }
                            >
                              {t("table.markStatus", {
                                status: t(`status.${nextStatus}`),
                              })}
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuGroup>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      }),
    ],
    [integrationNames, locale, onOpenOrder, onRequestStatusTransition, t],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: {
      rowSelection,
    },
    getRowId: (row) => row.id,
    enableRowSelection: true,
    onRowSelectionChange,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="space-y-3">
      <Table
        containerProps={{
          tabIndex: 0,
          role: "region",
          "aria-labelledby": "orders-table-caption",
          className:
            "rounded-xl border bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        }}
      >
        <TableCaption id="orders-table-caption" className="sr-only">
          {t("table.caption")}
        </TableCaption>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id} scope="col">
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
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-state={row.getIsSelected() ? "selected" : undefined}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span aria-live="polite" className="tabular-nums">
          {t("table.showingLoaded", { count: orders.length })}
        </span>
        {hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onLoadMore}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? (
              <>
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                <span>{t("table.loadingMore")}</span>
              </>
            ) : (
              <span>{t("table.loadMore")}</span>
            )}
          </Button>
        ) : (
          <span>{t("table.endOfResults")}</span>
        )}
      </div>
    </div>
  );
}
