import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { DailyOverview } from "@/components/openbase/daily-overview";
import { PageHeader } from "@/components/openbase/page-header";
import { buttonVariants } from "@/components/ui/button";
import { getServerAuthState } from "@/lib/auth/server-session";
import { cn } from "@/lib/utils";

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
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "bg-card",
              )}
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
