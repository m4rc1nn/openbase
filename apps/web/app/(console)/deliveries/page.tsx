import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeliveriesCatalog } from "@/features/deliveries/deliveries-catalog";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("deliveriesTitle"),
  };
}

export default function DeliveriesPage() {
  return <DeliveriesCatalog />;
}
