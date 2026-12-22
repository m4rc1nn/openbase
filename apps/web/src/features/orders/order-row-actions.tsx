"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import {
  ArrowUpRight,
  Download,
  ExternalLink,
  MoreHorizontal,
  PackageCheck,
  Printer,
  Tag,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { prefetchOrderDetail, useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { isDestructiveOrderStatus } from "./order-status-actions";

export interface OrderRowActionsProps {
  readonly order: OrderSummary;
  readonly detailHref?: string;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderRowActions({
  order,
  detailHref,
  onRequestStatusTransition,
}: OrderRowActionsProps) {
  const t = useTranslations("orders");
  const router = useRouter();
  const queryClient = useQueryClient();
  const shipment = order.shipment;
  const isPackable =
    order.status === OrderStatus.PAID || order.status === OrderStatus.PACKED;
  const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];
  const standardTransitions = allowedNext.filter(
    (nextStatus) => !isDestructiveOrderStatus(nextStatus),
  );
  const destructiveTransitions = allowedNext.filter((nextStatus) =>
    isDestructiveOrderStatus(nextStatus),
  );
  const resolvedDetailHref =
    detailHref ?? `/orders/${encodeURIComponent(order.id)}`;
  const packHref = `/packing?orderId=${encodeURIComponent(order.id)}`;

  const packHoverHandlers = useHoverIntent(() => {
    router.prefetch(packHref);
    prefetchOrderDetail(queryClient, order.id);
  });
  const detailHoverHandlers = useHoverIntent(() => {
    router.prefetch(resolvedDetailHref);
    prefetchOrderDetail(queryClient, order.id);
  });

  const hasShipmentItems = Boolean(shipment?.hasLabel || shipment?.trackingUrl);
  const hasOverflowItems = allowedNext.length > 0 || hasShipmentItems;
  const overflowAriaLabel = t("table.actionsForOrder", {
    externalOrderId: order.externalOrderId,
  });

  return (
    <div
      data-row-interactive="true"
      className="flex shrink-0 items-center justify-end gap-1.5"
    >
      {isPackable ? (
        <Link
          href={packHref}
          onMouseEnter={packHoverHandlers.onMouseEnter}
          onMouseLeave={packHoverHandlers.onMouseLeave}
          onFocus={packHoverHandlers.onFocus}
          className={cn(
            buttonVariants({ variant: "default", size: "sm" }),
            "h-9 gap-1.5 px-3.5 focus-visible:ring-1",
          )}
        >
          <PackageCheck aria-hidden="true" className="size-3.5" />
          <span>{t("table.packShort")}</span>
        </Link>
      ) : shipment?.hasLabel ? (
        <a
          href={getShipmentLabelUrl(order.id, "inline")}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "h-9 gap-1.5 px-3.5 focus-visible:ring-1",
          )}
        >
          <Printer aria-hidden="true" className="size-3.5" />
          <span>{t("table.labelShort")}</span>
        </a>
      ) : null}

      <Link
        href={resolvedDetailHref}
        onMouseEnter={detailHoverHandlers.onMouseEnter}
        onMouseLeave={detailHoverHandlers.onMouseLeave}
        onFocus={detailHoverHandlers.onFocus}
        aria-label={t("table.openDetailsAria", {
          externalOrderId: order.externalOrderId,
        })}
        className={cn(
          buttonVariants({ variant: "outline", size: "sm" }),
          "h-9 gap-1.5 px-3.5 focus-visible:ring-1",
        )}
      >
        <span>{t("table.detailsShort")}</span>
        <ArrowUpRight aria-hidden="true" className="size-3.5" />
      </Link>

      {hasOverflowItems ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground focus-visible:ring-1"
                      aria-label={overflowAriaLabel}
                    />
                  }
                >
                  <MoreHorizontal aria-hidden="true" className="size-4" />
                  <span className="sr-only">{overflowAriaLabel}</span>
                </DropdownMenuTrigger>
              }
            />
            <TooltipContent>{overflowAriaLabel}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            align="end"
            className="min-w-52"
            finalFocus={() =>
              !document.querySelector('[role="alertdialog"], [role="dialog"]')
            }
          >
            {hasShipmentItems && shipment ? (
              <DropdownMenuGroup>
                {shipment.hasLabel ? (
                  <DropdownMenuItem
                    render={
                      <a
                        href={getShipmentLabelUrl(order.id, "attachment")}
                        download
                      />
                    }
                  >
                    <Download aria-hidden="true" className="size-4" />
                    <span>{t("detail.downloadLabel")}</span>
                  </DropdownMenuItem>
                ) : null}
                {shipment.trackingUrl ? (
                  <DropdownMenuItem
                    render={
                      <a
                        href={shipment.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      />
                    }
                  >
                    <ExternalLink aria-hidden="true" className="size-4" />
                    <span>{t("table.trackShipment")}</span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
            ) : null}

            {hasShipmentItems && standardTransitions.length > 0 ? (
              <DropdownMenuSeparator />
            ) : null}

            {standardTransitions.length > 0 ? (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("table.changeStatus")}</DropdownMenuLabel>
                {standardTransitions.map((nextStatus) => (
                  <DropdownMenuItem
                    key={nextStatus}
                    onClick={() => onRequestStatusTransition(order, nextStatus)}
                  >
                    <Tag aria-hidden="true" className="size-4" />
                    <span>
                      {t("table.markStatus", {
                        status: t(`status.${nextStatus}`),
                      })}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ) : null}

            {(hasShipmentItems || standardTransitions.length > 0) &&
            destructiveTransitions.length > 0 ? (
              <DropdownMenuSeparator />
            ) : null}

            {destructiveTransitions.length > 0 ? (
              <DropdownMenuGroup>
                {standardTransitions.length === 0 ? (
                  <DropdownMenuLabel>
                    {t("table.changeStatus")}
                  </DropdownMenuLabel>
                ) : null}
                {destructiveTransitions.map((nextStatus) => (
                  <DropdownMenuItem
                    key={nextStatus}
                    variant="destructive"
                    onClick={() => onRequestStatusTransition(order, nextStatus)}
                  >
                    <Tag aria-hidden="true" className="size-4" />
                    <span>
                      {t("table.markStatus", {
                        status: t(`status.${nextStatus}`),
                      })}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
