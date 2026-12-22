import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Skeleton } from "@/components/ui/skeleton";
import { OrdersInbox } from "@/features/orders/orders-inbox";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("ordersTitle"),
  };
}

function OrdersInboxFallback() {
  return (
    <div aria-busy="true" className="space-y-3">
      <Skeleton className="h-10 w-64 rounded-lg" />
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export default function OrdersPage() {
  return (
    <div className="space-y-6">
      <Suspense fallback={<OrdersInboxFallback />}>
        <OrdersInbox showHeader />
      </Suspense>
    </div>
  );
}
