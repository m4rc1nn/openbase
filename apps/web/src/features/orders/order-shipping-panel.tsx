"use client";

import { useState } from "react";
import {
  extractOrderOperationalSignals,
  OrderStatus,
  type Address,
  type OrderShipmentSummary,
  type OrderSummary,
} from "@openbase/contracts";
import {
  Download,
  ExternalLink,
  FileText,
  MapPin,
  Package,
  Truck,
  User,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import {
  StatusBadge,
  isKnownShipmentStatus,
  mapShipmentStatusTone,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCancelOrderShipmentMutation } from "@/hooks/use-shipment-mutations";
import { getShipmentLabelUrl } from "@/lib/api/shipments";
import { toSafeExternalUrl } from "@/lib/safe-url";

function formatAddressLines(
  address: Address,
  formatPhone: (phone: string) => string,
  formatNip: (nip: string) => string,
): readonly string[] {
  const streetLine = address.apartmentNumber
    ? `${address.street} ${address.buildingNumber}/${address.apartmentNumber}`
    : `${address.street} ${address.buildingNumber}`;
  return [
    address.name,
    ...(address.company ? [address.company] : []),
    streetLine,
    `${address.postalCode} ${address.city}, ${address.countryCode}`,
    ...(address.phoneNumber ? [formatPhone(address.phoneNumber)] : []),
    ...(address.nip ? [formatNip(address.nip)] : []),
  ];
}

function formatCarrierName(carrier: string): string {
  const normalized = carrier.trim().toUpperCase();
  switch (normalized) {
    case "INPOST":
      return "InPost";
    case "ALLEGRO":
    case "ALLEGRO_WZA":
      return "Allegro";
    case "ERLI":
      return "ERLI";
    case "ERLI_SHIPPING":
      return "Przesyłki z ERLI";
    case "DPD":
      return "DPD";
    case "DHL":
      return "DHL";
    case "ORLEN":
    case "ORLEN_PACZKA":
      return "Orlen Paczka";
    case "POCZTA_POLSKA":
      return "Poczta Polska";
    case "UPS":
      return "UPS";
    case "GLS":
      return "GLS";
    case "FEDEX":
      return "FedEx";
    default:
      return carrier;
  }
}

export interface OrderShippingPanelProps {
  readonly order: OrderSummary;
  readonly shipment: OrderShipmentSummary | null;
  readonly layout?: "grid" | "stacked";
}

export function OrderShippingPanel({
  order,
  shipment,
  layout = "grid",
}: OrderShippingPanelProps) {
  const tOrders = useTranslations("orders");
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const cancelMutation = useCancelOrderShipmentMutation();
  const canCancelShipment =
    Boolean(shipment) &&
    shipment?.status !== "CANCELLED" &&
    order.status !== OrderStatus.DISPATCHED &&
    order.status !== OrderStatus.DELIVERED;
  const signals = extractOrderOperationalSignals(order);
  const buyerLogin = order.buyerLogin ?? signals.buyerLogin;
  const deliveryMethod = order.deliveryMethod ?? signals.deliveryMethod;
  const hasInvoiceRequest =
    order.hasInvoiceRequest ?? signals.hasInvoiceRequest;

  const deliveryLines = formatAddressLines(
    order.deliveryAddress,
    (phone) => tOrders("detail.phoneLine", { phone }),
    (nip) => tOrders("detail.nipLine", { nip }),
  );
  const invoiceLines = order.invoiceAddress
    ? formatAddressLines(
        order.invoiceAddress,
        (phone) => tOrders("detail.phoneLine", { phone }),
        (nip) => tOrders("detail.nipLine", { nip }),
      )
    : null;

  const displayTrackingNumber = shipment
    ? shipment.trackingNumber === "PENDING"
      ? tOrders("detail.pendingWaybill")
      : shipment.trackingNumber
    : "";

  return (
    <div
      className={
        layout === "stacked" ? "space-y-4" : "grid gap-4 lg:grid-cols-2"
      }
    >
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <User aria-hidden="true" className="size-4 text-muted-foreground" />
            <span>{tOrders("detail.customerHeading")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">
                {order.customerName}
              </span>
              {buyerLogin ? (
                <Badge variant="secondary" className="text-xs font-normal">
                  @{buyerLogin}
                </Badge>
              ) : null}
            </div>
            <div className="break-all text-xs text-muted-foreground">
              {order.customerEmail}
            </div>
            {order.customerPhone ? (
              <div className="text-xs text-muted-foreground">
                {order.customerPhone}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5 border-t pt-3">
            <div className="text-xs font-medium text-muted-foreground">
              {tOrders("detail.deliveryAddressLabel")}
            </div>
            {deliveryMethod ? (
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Truck
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span>{deliveryMethod}</span>
              </p>
            ) : null}
            <address className="text-sm not-italic leading-relaxed text-foreground">
              {deliveryLines.map((line, index) => (
                <div key={`${index}-${line}`}>{line}</div>
              ))}
            </address>
            {order.pickupPointId ? (
              <p className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-foreground">
                <MapPin
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span translate="no" className="font-mono font-medium">
                  {tOrders("detail.pickupPoint", { id: order.pickupPointId })}
                </span>
                {signals.pickupPointName ? (
                  <span className="text-muted-foreground">
                    ({signals.pickupPointName})
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>

          {hasInvoiceRequest ? (
            <div className="space-y-1.5 border-t pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                <FileText aria-hidden="true" className="size-3.5" />
                <span>{tOrders("detail.invoiceHeading")}</span>
              </div>
              {invoiceLines ? (
                <address className="text-sm not-italic leading-relaxed text-foreground">
                  {invoiceLines.map((line, index) => (
                    <div key={`${index}-${line}`}>{line}</div>
                  ))}
                </address>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {tOrders("detail.invoiceRequestedNoAddress")}
                </p>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Package
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <span>{tOrders("detail.shipmentHeading")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {shipment ? (
            <>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {formatCarrierName(shipment.carrier)}
                  </span>
                  <StatusBadge
                    label={
                      shipment.status === "CREATED" && shipment.hasLabel
                        ? tOrders("table.labelReadyBadge")
                        : isKnownShipmentStatus(shipment.status)
                          ? tOrders(`detail.shipmentStatus.${shipment.status}`)
                          : shipment.status
                    }
                    tone={mapShipmentStatusTone(shipment.status)}
                  />
                </div>
                <p
                  translate="no"
                  className="break-all font-mono text-sm text-foreground"
                >
                  {tOrders("detail.trackingLabel", {
                    trackingNumber: displayTrackingNumber,
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                {shipment.hasLabel ? (
                  <a
                    href={getShipmentLabelUrl(order.id, "attachment")}
                    download
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    <Download aria-hidden="true" className="size-3.5" />
                    <span>
                      {tOrders("detail.downloadLabel")}
                      {shipment.labelFormat ? ` (${shipment.labelFormat})` : ""}
                    </span>
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {shipment.status === "CANCELLED"
                      ? tOrders("detail.labelNotAvailable")
                      : tOrders("detail.labelExternalOnly")}
                  </span>
                )}
                {(() => {
                  const safeTrackingUrl = toSafeExternalUrl(
                    shipment.trackingUrl,
                  );
                  return safeTrackingUrl ? (
                    <a
                      href={safeTrackingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      <span>{tOrders("detail.trackAction")}</span>
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  ) : null;
                })()}
                {canCancelShipment ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => {
                      cancelMutation.reset();
                      setCancelDialogOpen(true);
                    }}
                  >
                    <XCircle aria-hidden="true" className="size-3.5" />
                    <span>{tOrders("detail.cancelShipmentAction")}</span>
                  </Button>
                ) : null}
              </div>

              <ConfirmActionDialog
                open={cancelDialogOpen}
                title={tOrders("detail.cancelShipmentDialogTitle")}
                description={tOrders("detail.cancelShipmentDialogDescription", {
                  trackingNumber: displayTrackingNumber,
                })}
                confirmLabel={tOrders("detail.cancelShipmentConfirm")}
                pendingLabel={tOrders("detail.cancelShipmentPending")}
                errorTitle={tOrders("detail.cancelShipmentErrorTitle")}
                isPending={cancelMutation.isPending}
                error={cancelMutation.error}
                onOpenChange={setCancelDialogOpen}
                onConfirm={() => {
                  cancelMutation.mutate(order.id, {
                    onSuccess: () => {
                      setCancelDialogOpen(false);
                    },
                  });
                }}
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tOrders("detail.noShipmentYet")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
