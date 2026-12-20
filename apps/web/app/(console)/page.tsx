import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import {
  filterNavGroupsByScopes,
  type NavItem,
} from "@/components/layout/navigation";
import { DailyOverview } from "@/components/openbase/daily-overview";
import { PageHeader } from "@/components/openbase/page-header";
import { getServerAuthState } from "@/lib/auth/server-session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("overviewTitle"),
  };
}

export default async function OverviewPage() {
  const [tOverview, auth] = await Promise.all([
    getTranslations("overview"),
    getServerAuthState(),
  ]);
  const visibleGroups = filterNavGroupsByScopes(auth.user?.scopes);
  const catalogItems: readonly NavItem[] =
    visibleGroups.find((group) => group.key === "catalog")?.items ?? [];

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6">
      <PageHeader
        title={tOverview("heading")}
        description={tOverview("subtitle")}
      />

      <DailyOverview scopes={auth.user?.scopes} catalogItems={catalogItems} />
    </div>
  );
}
