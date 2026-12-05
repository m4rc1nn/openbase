import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  filterNavGroupsByScopes,
  type NavItem,
} from "@/components/layout/navigation";
import { OperationsOverview } from "@/components/openbase/operations-overview";
import { PageHeader } from "@/components/openbase/page-header";
import { getServerAuthState } from "@/lib/auth/server-session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("overviewTitle"),
  };
}

export default async function OverviewPage() {
  const [tOverview, tNav, tCommon, auth] = await Promise.all([
    getTranslations("overview"),
    getTranslations("nav"),
    getTranslations("common"),
    getServerAuthState(),
  ]);
  const workspaceLinks: readonly NavItem[] = filterNavGroupsByScopes(
    auth.user?.scopes,
  )
    .flatMap((group) => group.items)
    .filter((item) => item.href !== "/");

  return (
    <div className="space-y-6">
      <PageHeader
        title={tOverview("heading")}
        description={tOverview("subtitle")}
      />

      <section aria-labelledby="workspaces-heading" className="space-y-4">
        <h2
          id="workspaces-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          {tOverview("workspacesHeading")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {workspaceLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Card className="h-full transition-colors group-hover:bg-muted/40">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between text-base">
                    <span>{tNav(`${item.key}.label`)}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    />
                  </CardTitle>
                  <CardDescription>
                    {tNav(`${item.key}.description`)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <span className="text-xs font-medium text-muted-foreground">
                    {tCommon("openWorkspace")}
                  </span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <details className="rounded-xl border bg-card/50 p-4">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
          {tOverview("readinessHeading")}
        </summary>
        <div className="mt-4">
          <OperationsOverview />
        </div>
      </details>
    </div>
  );
}
