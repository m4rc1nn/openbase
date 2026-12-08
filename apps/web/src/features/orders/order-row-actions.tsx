"use client";

import Link from "next/link";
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
  const shipment = order.shipment;
  const isPackable =
    order.status === OrderStatus.PAID || order.status === OrderStatus.PACKED;
  const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];
  const resolvedDetailHref =
    detailHref ?? `/orders/${encodeURIComponent(order.id)}`;

  const hasOverflowItems =
    allowedNext.length > 0 ||
    Boolean(shipment?.trackingUrl) ||
    Boolean(shipment?.hasLabel);

  return (
    <div
      data-row-interactive="true"
      className="flex shrink-0 items-center justify-end gap-1"
    >
      {isPackable ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                href={`/packing?orderId=${encodeURIComponent(order.id)}`}
                aria-label={t("table.packShort")}
                className={cn(
                  buttonVariants({ variant: "outline", size: "icon-sm" }),
                  "size-8",
                )}
              >
                <PackageCheck aria-hidden="true" className="size-4" />
              </Link>
            }
          />
          <TooltipContent>{t("table.packShort")}</TooltipContent>
        </Tooltip>
      ) : shipment?.hasLabel ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <a
                href={getShipmentLabelUrl(order.id, "inline")}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("table.labelShort")}
                className={cn(
                  buttonVariants({ variant: "outline", size: "icon-sm" }),
                  "size-8",
                )}
              >
                <Printer aria-hidden="true" className="size-4" />
              </a>
            }
          />
          <TooltipContent>{t("table.labelShort")}</TooltipContent>
        </Tooltip>
      ) : null}

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href={resolvedDetailHref}
              aria-label={t("table.openDetailsAria", {
                externalOrderId: order.externalOrderId,
              })}
              className={cn(
                buttonVariants({ variant: "outline", size: "icon-sm" }),
                "size-8",
              )}
            >
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </Link>
          }
        />
        <TooltipContent>{t("table.detailsShort")}</TooltipContent>
      </Tooltip>

      {hasOverflowItems ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-8 shrink-0"
                aria-label={t("table.actionsForOrder", {
                  externalOrderId: order.externalOrderId,
                })}
              />
            }
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {shipment?.hasLabel || shipment?.trackingUrl ? (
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

            {(shipment?.hasLabel || shipment?.trackingUrl) &&
            allowedNext.length > 0 ? (
              <DropdownMenuSeparator />
            ) : null}

            {allowedNext.length > 0 ? (
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("table.changeStatus")}</DropdownMenuLabel>
                {allowedNext.map((nextStatus) => (
                  <DropdownMenuItem
                    key={nextStatus}
                    variant={
                      isDestructiveOrderStatus(nextStatus)
                        ? "destructive"
                        : "default"
                    }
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
