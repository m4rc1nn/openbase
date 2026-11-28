import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { ApiKeysManager } from "@/features/api-keys/api-keys-manager";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("apiKeysTitle"),
  };
}

export default async function ApiKeysPage() {
  const t = await getTranslations("apiKeys");

  return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

        <ApiKeysManager />
      </div>
      );
}
