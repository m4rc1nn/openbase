"use client";

import Link from "next/link";
import {
  ORDER_STATUS_TRANSITIONS,
  OrderStatus,
  type OrderSummary,
} from "@openbase/contracts";
import {
  ArrowRightCircle,
  ArrowUpRight,
  Download,
  ExternalLink,
  MoreHorizontal,
  PackageCheck,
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
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { cn } from "@/lib/utils";
import {
  getPrimaryForwardOrderTransition,
  isDestructiveOrderStatus,
} from "./order-status-actions";

export interface OrderRowActionsProps {
  readonly order: OrderSummary;
  readonly onRequestStatusTransition: (
    order: OrderSummary,
    nextStatus: OrderStatus,
  ) => void;
}

export function OrderRowActions({
  order,
  onRequestStatusTransition,
}: OrderRowActionsProps) {
  const t = useTranslations("orders");
  const shipment = order.shipment;
  const isPackable =
    order.status === OrderStatus.PAID || order.status === OrderStatus.PACKED;
  const allowedNext = ORDER_STATUS_TRANSITIONS[order.status];
  const primaryForwardStatus = getPrimaryForwardOrderTransition(order.status);

  const hasOverflowItems =
    allowedNext.length > 0 || Boolean(shipment?.trackingUrl);

  return (
    <div
      data-row-interactive="true"
      className="flex shrink-0 items-center justify-end gap-1.5"
    >
      {isPackable ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                href={`/packing?orderId=${encodeURIComponent(order.id)}`}
                aria-label={t("table.goToPacking")}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                )}
              >
                <PackageCheck aria-hidden="true" className="size-3.5" />
                <span className="hidden xl:inline">{t("table.packShort")}</span>
              </Link>
            }
          />
          <TooltipContent>{t("table.goToPacking")}</TooltipContent>
        </Tooltip>
      ) : null}

      {primaryForwardStatus ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                className="size-8 shrink-0"
                aria-label={t("table.markStatus", {
                  status: t(`status.${primaryForwardStatus}`),
                })}
                onClick={() =>
                  onRequestStatusTransition(order, primaryForwardStatus)
                }
              >
                <ArrowRightCircle aria-hidden="true" className="size-3.5" />
              </Button>
            }
          />
          <TooltipContent>
            {t("table.markStatus", {
              status: t(`status.${primaryForwardStatus}`),
            })}
          </TooltipContent>
        </Tooltip>
      ) : null}

      {shipment?.hasLabel ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <a
                href={getShipmentLabelUrl(order.id)}
                download
                aria-label={t("detail.downloadLabel")}
                className={cn(
                  buttonVariants({ variant: "outline", size: "icon-sm" }),
                  "size-8 shrink-0",
                )}
              >
                <Download aria-hidden="true" className="size-3.5" />
              </a>
            }
          />
          <TooltipContent>{t("detail.downloadLabel")}</TooltipContent>
        </Tooltip>
      ) : null}

      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href={`/orders/${encodeURIComponent(order.id)}`}
              aria-label={t("table.openDetailsAria", {
                externalOrderId: order.externalOrderId,
              })}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <span>{t("table.detailsShort")}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          }
        />
        <TooltipContent>{t("table.viewDetails")}</TooltipContent>
      </Tooltip>

      {hasOverflowItems ? (
        <>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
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
            <DropdownMenuContent align="end" className="min-w-48">
              {shipment?.trackingUrl ? (
                <DropdownMenuGroup>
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
                </DropdownMenuGroup>
              ) : null}

              {shipment?.trackingUrl && allowedNext.length > 0 ? (
                <DropdownMenuSeparator />
              ) : null}

              {allowedNext.length > 0 ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    {t("table.changeStatus")}
                  </DropdownMenuLabel>
                  {allowedNext.map((nextStatus) => (
                    <DropdownMenuItem
                      key={nextStatus}
                      variant={
                        isDestructiveOrderStatus(nextStatus)
                          ? "destructive"
                          : "default"
                      }
                      onClick={() =>
                        onRequestStatusTransition(order, nextStatus)
                      }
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
        </>
      ) : null}
    </div>
  );
}
