import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { IntegrationsManager } from "@/features/integrations/integrations-manager";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("integrationsTitle"),
  };
}

export default async function IntegrationsPage() {
  return <IntegrationsManager />;
}
