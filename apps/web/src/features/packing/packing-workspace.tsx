"use client";

import {
  OrderStatus,
  canTransitionOrderStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { MapPin, Package } from "lucide-react";
import { useTranslations } from "next-intl";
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
import { OrderSafetyBanners } from "@/features/orders/order-safety-banners";
import { countTotalOrderUnits } from "./packing-state";

export interface PackingWorkspaceProps {
  readonly detail: OrderDetailResponse;
  readonly isMarkingPacked: boolean;
  readonly markPackedError: Error | null;
  readonly onMarkAsPacked: () => void;
}

export function PackingWorkspace({
  detail,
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

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle translate="no" className="font-mono text-lg">
                {order.externalOrderId}
              </CardTitle>
              <StatusBadge
                label={tOrders(`status.${order.status}`)}
                tone={mapOrderStatusTone(order.status)}
              />
            </div>
            <CardDescription>
              {order.customerName} ({order.customerEmail})
              {order.pickupPointId ? (
                <span className="ml-2 inline-flex items-center gap-1 font-mono text-xs text-foreground">
                  <MapPin aria-hidden="true" className="size-3" />
                  {order.pickupPointId}
                </span>
              ) : null}
            </CardDescription>
          </div>

          <Badge variant="secondary" className="gap-1.5 tabular-nums">
            <Package aria-hidden="true" className="size-3.5" />
            <span>
              {tPacking("workspace.itemsSummary", {
                items: items.length,
                units: totalUnits,
              })}
            </span>
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <OrderSafetyBanners order={order} />

        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tPacking("workspace.noItems")}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <EntityThumbnail
                    src={item.imageUrl}
                    alt={item.name}
                    size="md"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-medium text-foreground">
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

                <Badge variant="outline" className="font-mono tabular-nums">
                  {tPacking("workspace.quantityBadge", {
                    quantity: item.quantity,
                  })}
                </Badge>
              </li>
            ))}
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
