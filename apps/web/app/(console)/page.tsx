import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { getTranslations } from "next-intl/server";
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
  const canReadAnalytics = Boolean(
    auth.user?.scopes.includes("analytics:read"),
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6">
      <PageHeader
        title={tOverview("heading")}
        description={tOverview("subtitle")}
        actions={
          canReadAnalytics ? (
            <Link
              href="/analytics"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[min(var(--radius-md),12px)] border border-border bg-card px-3 text-sm font-medium whitespace-nowrap text-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50"
            >
              <BarChart3 aria-hidden="true" className="size-3.5" />
              <span>{tOverview("openAnalytics")}</span>
            </Link>
          ) : undefined
        }
      />

      <DailyOverview scopes={auth.user?.scopes} />
    </div>
  );
}
