import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/openbase/page-header";
import { PackingStation } from "@/features/packing/packing-station";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("packingTitle"),
  };
}

export default async function PackingPage() {
  const t = await getTranslations("packing");

  return (
      <div className="space-y-4">
        <PageHeader title={t("pageTitle")} description={t("pageSubtitle")} />

        <PackingStation />
      </div>
      );
}
