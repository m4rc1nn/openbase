import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DailyOverview } from "@/components/openbase/daily-overview";

import { getServerAuthState } from "@/lib/auth/server-session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("overviewTitle"),
  };
}

export default async function OverviewPage() {
  const auth = await getServerAuthState();
  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <DailyOverview scopes={auth.user?.scopes} />
    </div>
  );
}
