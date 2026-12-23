import type { Metadata } from "next";
import { DeliveryOrdersWorkspace } from "@/features/delivery-orders/delivery-orders-workspace";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return { title: t("deliveryOrdersTitle") };
}

export default function DeliveryOrdersPage() {
  return <DeliveryOrdersWorkspace />;
}
