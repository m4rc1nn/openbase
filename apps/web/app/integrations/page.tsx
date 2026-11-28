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
  const t = await getTranslations("integrations");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
          {t("pageTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("pageSubtitle")}</p>
      </div>

      <IntegrationsManager />
    </div>
  );
}
