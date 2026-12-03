"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { QueryLoadingCard } from "@/components/openbase/query-state-cards";
import { Badge } from "@/components/ui/badge";
import { useInventoryReservations } from "@/features/inventory/use-inventory-queries";

export interface VariantReservationsListProps {
  readonly variantId: string;
  readonly totalReserved: number;
}

export function VariantReservationsList({
  variantId,
  totalReserved,
}: VariantReservationsListProps) {
  const t = useTranslations("products.detail");
  const reservationsQuery = useInventoryReservations(
    { variantId, status: "ACTIVE", limit: 20 },
    Boolean(variantId),
  );
  const reservations = reservationsQuery.data?.data ?? [];

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
        <span>{t("orderReservations")}</span>
        <span className="tabular-nums">{totalReserved}</span>
      </div>
      {reservationsQuery.isLoading ? (
        <QueryLoadingCard loadingLabel={t("orderReservations")} rows={2} />
      ) : reservations.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("noReservations")}</p>
      ) : (
        <div className="space-y-1.5">
          {reservations.map((res) => (
            <div
              key={res.id}
              className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
            >
              <Link
                href={`/orders?orderId=${encodeURIComponent(res.orderId)}`}
                className="font-mono font-medium underline-offset-4 hover:underline"
              >
                #{res.externalOrderId ?? res.orderId.slice(0, 8)}
              </Link>
              <div className="flex items-center gap-2">
                {res.orderStatus ? (
                  <Badge variant="outline">{res.orderStatus}</Badge>
                ) : null}
                <span className="font-semibold tabular-nums">
                  {res.quantity}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
