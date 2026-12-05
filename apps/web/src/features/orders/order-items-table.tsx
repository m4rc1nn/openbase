"use client";

import Link from "next/link";
import type { OrderLineItemResponse } from "@openbase/contracts";
import { useLocale, useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/formatters";

export function getOrderItemCatalogHref(
  item: OrderLineItemResponse,
): string | null {
  if (item.productId && item.variantId) {
    return `/products/${encodeURIComponent(item.productId)}?variantId=${encodeURIComponent(item.variantId)}`;
  }
  if (item.sku && item.sku.trim().length > 0) {
    return `/products?search=${encodeURIComponent(item.sku.trim())}`;
  }
  return null;
}

export interface OrderItemsTableProps {
  readonly currency: string;
  readonly items: readonly OrderLineItemResponse[];
  readonly maxRows?: number;
}

export function OrderItemsTable({
  currency,
  items,
  maxRows,
}: OrderItemsTableProps) {
  const tOrders = useTranslations("orders");
  const locale = useLocale();

  if (items.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
        {tOrders("detail.noLineItems")}
      </p>
    );
  }

  const visibleItems =
    typeof maxRows === "number" ? items.slice(0, maxRows) : items;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader className="bg-[color-mix(in_oklab,var(--card),var(--muted)_40%)]">
          <TableRow className="bg-inherit hover:bg-inherit">
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.itemColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.skuColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.qtyColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.unitGrossColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.vatColumn")}
            </TableHead>
            <TableHead
              scope="col"
              className="h-9 px-2.5 text-right text-xs font-medium text-muted-foreground"
            >
              {tOrders("detail.lineTotalColumn")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visibleItems.map((item) => {
            const catalogHref = getOrderItemCatalogHref(item);
            const numericUnit = Number(item.unitPriceGross);
            const lineTotal = Number.isFinite(numericUnit)
              ? numericUnit * item.quantity
              : item.unitPriceGross;

            return (
              <TableRow key={item.id}>
                <TableCell className="max-w-72 px-2.5 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <EntityThumbnail
                      src={item.imageUrl}
                      alt={item.name}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">
                        {item.name}
                      </div>
                      {item.ean ? (
                        <div
                          translate="no"
                          className="truncate font-mono text-xs text-muted-foreground"
                        >
                          {tOrders("detail.eanLine", { ean: item.ean })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell
                  translate="no"
                  className="px-2.5 py-2 font-mono text-xs"
                >
                  {catalogHref ? (
                    <Link
                      href={catalogHref}
                      className="text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {item.sku || "—"}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm tabular-nums">
                  {item.quantity > 1 ? (
                    <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-900 dark:text-amber-200">
                      {item.quantity}
                    </span>
                  ) : (
                    item.quantity
                  )}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm whitespace-nowrap tabular-nums">
                  {formatMoney(item.unitPriceGross, currency, locale)}
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                  {item.vatRate}%
                </TableCell>
                <TableCell className="px-2.5 py-2 text-right text-sm font-medium whitespace-nowrap tabular-nums">
                  {formatMoney(lineTotal, currency, locale)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
