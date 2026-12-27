"use client";

import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";
import type { OrderStatus, OrderSummary } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import {
  DataTablePagination,
  type TablePageSizeSetting,
} from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { OrderBlockCard } from "./order-block-card";

export interface OrdersBlockListProps {
  readonly orders: readonly OrderSummary[];
  readonly integrationNames: ReadonlyMap<string, string>;
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: OnChangeFn<RowSelectionState>;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly pageSize?: TablePageSizeSetting;
  readonly onPageSizeChange?: (next: TablePageSizeSetting) => void;
  readonly getDetailHref?: (order: OrderSummary) => string;
  readonly onRequestStatusTransition?: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrdersBlockList({
  orders,
  integrationNames,
  rowSelection,
  onRowSelectionChange,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  pageSize,
  onPageSizeChange,
  getDetailHref,
  onRequestStatusTransition,
}: OrdersBlockListProps) {
  const t = useTranslations("orders");

  const selectedCount = orders.reduce(
    (count, order) => count + (rowSelection[order.id] ? 1 : 0),
    0,
  );
  const allSelected = orders.length > 0 && selectedCount === orders.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const handleToggleAll = (checked: boolean) => {
    if (checked) {
      const next: RowSelectionState = {};
      for (const order of orders) {
        next[order.id] = true;
      }
      onRowSelectionChange(next);
    } else {
      onRowSelectionChange({});
    }
  };

  const handleToggleOne = (orderId: string, checked: boolean) => {
    onRowSelectionChange((prev) => {
      if (checked) {
        return { ...prev, [orderId]: true };
      }
      return Object.fromEntries(
        Object.entries(prev).filter(([id]) => id !== orderId),
      );
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            onCheckedChange={(checked) => handleToggleAll(checked === true)}
            aria-label={t("table.selectAll")}
          />
          <span>{t("blocks.selectAllVisible", { count: orders.length })}</span>
        </label>

        {selectedCount > 0 ? (
          <Badge
            variant="secondary"
            className="px-2 py-0.5 text-xs tabular-nums"
          >
            {t("batch.selectedCount", { count: selectedCount })}
          </Badge>
        ) : null}
      </div>

      <div className="space-y-4">
        {orders.map((order) => (
          <OrderBlockCard
            key={order.id}
            order={order}
            integrationName={integrationNames.get(order.integrationId)}
            isSelected={Boolean(rowSelection[order.id])}
            onToggleSelect={(checked) => handleToggleOne(order.id, checked)}
            detailHref={getDetailHref?.(order)}
            onRequestStatusTransition={onRequestStatusTransition}
          />
        ))}
      </div>

      <DataTablePagination
        loadedCount={orders.length}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}
