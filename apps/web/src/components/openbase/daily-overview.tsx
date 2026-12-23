"use client";
import { useQuery } from "@tanstack/react-query";
import { type SalesReport, ProductVariantKind } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Clock3 } from "lucide-react";
import { SalesOverview } from "@/features/sales/sales-overview";
import { listMarketplaceOffers } from "@/lib/api/marketplace-offers";

import { listProducts } from "@/lib/api/products";
import { queryKeys } from "@/lib/query-keys";

export function DailyOverview({ scopes = [] }: { scopes?: readonly string[] }) {
  const tOverview = useTranslations("overview");
  const t = useTranslations("sales");
  const canReadOrders = scopes.includes("orders:read");
  const canReadProducts = scopes.includes("products:read");
  const productsSummaryQuery = useQuery({
    queryKey: [...queryKeys.products.all(), "overview-summary"] as const,
    queryFn: ({ signal }) =>
      listProducts({ kind: ProductVariantKind.STANDARD, limit: 1 }, signal),
    enabled: canReadProducts,
    refetchInterval: 60000,
    retry: 1,
  });

  const offersSummaryQuery = useQuery({
    queryKey: [
      ...queryKeys.marketplaceOffers.all(),
      "overview-summary",
    ] as const,
    queryFn: ({ signal }) => listMarketplaceOffers({ limit: 1 }, signal),
    enabled: canReadProducts,
    refetchInterval: 60000,
    retry: 1,
  });

  const renderAlerts = (queue?: SalesReport["queue"]) => {
    const alerts = [
      {
        href: "/orders?statusGroup=TO_SHIP",
        label: t("due"),
        count: queue?.due,
      },
      {
        href: "/orders?statusGroup=UNPAID",
        label: tOverview("unpaidOrders"),
        count: queue?.unpaid,
      },
      {
        href: "/marketplace-offers?syncStatus=FAILED",
        label: t("failed"),
        count: canReadProducts && offersSummaryQuery.data?.summary?.syncFailed,
      },
      {
        href: "/marketplace-offers?linkStatus=UNLINKED",
        label: tOverview("unlinkedOffers"),
        count: canReadProducts && offersSummaryQuery.data?.summary?.unlinked,
      },
      {
        href: "/products?nearExpiry=true",
        label: tOverview("nearExpiryProducts"),
        count:
          canReadProducts &&
          productsSummaryQuery.data?.summary?.nearExpiryProductsCount,
      },
    ].filter((a) => a.count);
    return alerts.length > 0 ? (
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
        <Clock3 size={17} />
        {alerts.map((a) => (
          <Link className="hover:underline" key={a.href} href={a.href}>
            <b>{a.count}</b> {a.label}
          </Link>
        ))}
      </div>
    ) : null;
  };
  if (canReadOrders) return <SalesOverview alerts={renderAlerts} />;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{tOverview("heading")}</h1>
      {renderAlerts() ?? <p>{tOverview("allCaughtUp")}</p>}
    </div>
  );
}
