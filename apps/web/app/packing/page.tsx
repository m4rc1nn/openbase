import type { Metadata } from "next";
import { PackageCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/openbase/empty-state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("packingTitle"),
  };
}

export default async function PackingPage() {
  const t = await getTranslations("placeholders.packing");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {t("title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <EmptyState
        icon={<PackageCheck className="size-5" />}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
      />
    </div>
  );
}
