import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { IntegrationsManager } from "@/features/integrations/integrations-manager";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("integrationsTitle"),
  };
}

export default async function IntegrationsPage() {
  const t = await getTranslations("integrations");

  return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

        <IntegrationsManager />
      </div>
      );
}
