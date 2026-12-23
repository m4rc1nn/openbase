import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { InventoryWorkspace } from "@/features/inventory/inventory-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return { title: t("inventoryTitle") };
}

export default function InventoryPage() {
  return <InventoryWorkspace />;
}
