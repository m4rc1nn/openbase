"use client";

import {
  extractOrderOperationalSignals,
  OrderStatus,
  canTransitionOrderStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import {
  FileText,
  MapPin,
  MessageSquare,
  Package,
  Printer,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { CopyableId } from "@/components/openbase/copyable-id";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import {
  StatusBadge,
  mapOrderStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import { countTotalOrderUnits } from "./packing-state";

export interface PackingWorkspaceProps {
  readonly detail: OrderDetailResponse;
  readonly sourceIntegrationName?: string;
  readonly isMarkingPacked: boolean;
  readonly markPackedError: Error | null;
  readonly onMarkAsPacked: () => void;
}

export function PackingWorkspace({
  detail,
  sourceIntegrationName,
  isMarkingPacked,
  markPackedError,
  onMarkAsPacked,
}: PackingWorkspaceProps) {
  const tPacking = useTranslations("packing");
  const tOrders = useTranslations("orders");

  const { order, items } = detail;
  const totalUnits = countTotalOrderUnits(items);
  const canMarkPacked = canTransitionOrderStatus(
    order.status,
    OrderStatus.PACKED,
  );
  const signals = extractOrderOperationalSignals(order);
  const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;
  const buyerMessage = order.buyerMessage ?? signals.buyerMessage;
  const hasInvoiceRequest =
    order.hasInvoiceRequest ?? signals.hasInvoiceRequest;

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-lg">
                {order.customerName || order.externalOrderId}
              </CardTitle>
              <StatusBadge
                label={tOrders(`status.${order.status}`)}
                tone={mapOrderStatusTone(order.status)}
              />
              {sourceIntegrationName ? (
                <Badge variant="outline" className="text-xs font-normal">
                  {sourceIntegrationName}
                </Badge>
              ) : null}
              {hasInvoiceRequest ? (
                <Badge
                  variant="outline"
                  className="gap-1 border-blue-500/30 bg-blue-500/10 text-xs text-blue-700 dark:text-blue-300"
                >
                  <FileText aria-hidden="true" className="size-3" />
                  <span>{tOrders("table.invoiceBadge")}</span>
                </Badge>
              ) : null}
            </div>
            <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CopyableId value={order.externalOrderId} />
              <span>{order.customerEmail}</span>
              {deliveryMethod ? (
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <Truck aria-hidden="true" className="size-3.5" />
                  <span>{deliveryMethod}</span>
                </span>
              ) : null}
              {order.pickupPointId ? (
                <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground">
                  <MapPin aria-hidden="true" className="size-3" />
                  <span>{order.pickupPointId}</span>
                </span>
              ) : null}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5 tabular-nums">
              <Package aria-hidden="true" className="size-3.5" />
              <span>
                {tPacking("workspace.itemsSummary", {
                  items: items.length,
                  units: totalUnits,
                })}
              </span>
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.print();
                }
              }}
            >
              <Printer aria-hidden="true" className="size-3.5" />
              <span>{tPacking("workspace.printPickingList")}</span>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <OrderSafetyBanners order={order} />

        {buyerMessage ? (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-950 dark:text-amber-100"
          >
            <MessageSquare
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
            />
            <div>
              <p className="text-xs font-semibold">
                {tOrders("detail.buyerMessageHeading")}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap">{buyerMessage}</p>
            </div>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tPacking("workspace.noItems")}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {items.map((item) => {
              const isMultiUnit = item.quantity > 1;
              return (
                <li
                  key={item.id}
                  className={
                    isMultiUnit
                      ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3"
                      : "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
                  }
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <EntityThumbnail
                      src={item.imageUrl}
                      alt={item.name}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-medium text-foreground">
                        {item.name}
                      </div>
                      <div
                        translate="no"
                        className="flex flex-wrap gap-3 font-mono text-xs text-muted-foreground"
                      >
                        <span>SKU: {item.sku}</span>
                        {item.ean ? <span>EAN: {item.ean}</span> : null}
                      </div>
                    </div>
                  </div>

                  <Badge
                    variant={isMultiUnit ? "default" : "outline"}
                    className={
                      isMultiUnit
                        ? "border-amber-600 bg-amber-500 px-2.5 py-1 font-mono text-sm font-bold text-amber-950 tabular-nums dark:bg-amber-400"
                        : "font-mono text-sm tabular-nums"
                    }
                  >
                    {tPacking("workspace.quantityBadge", {
                      quantity: item.quantity,
                    })}
                  </Badge>
                </li>
              );
            })}
          </ul>
        )}

        <Separator />

        {markPackedError ? <ProblemAlert error={markPackedError} /> : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {order.status === OrderStatus.PAID ? (
            <>
              <p className="text-xs text-muted-foreground">
                {tPacking("workspace.markPackedHint")}
              </p>
              <Button
                type="button"
                disabled={!canMarkPacked || isMarkingPacked}
                onClick={onMarkAsPacked}
              >
                {isMarkingPacked
                  ? tPacking("workspace.markingPacked")
                  : tPacking("workspace.markPackedButton")}
              </Button>
            </>
          ) : order.status === OrderStatus.PACKED ? (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {tPacking("workspace.alreadyPackedHint")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {tPacking("workspace.alreadyDispatchedHint")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
