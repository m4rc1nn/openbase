import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PRIMARY_NAV_ITEMS } from "@/components/layout/navigation";
import { OperationsOverview } from "@/components/openbase/operations-overview";

export default function OverviewPage() {
  const workspaceLinks = PRIMARY_NAV_ITEMS.filter((item) => item.href !== "/");

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Operations Overview
        </h1>
        <p className="text-sm text-muted-foreground">
          Monitor OpenBase core infrastructure readiness and navigate to
          operator workspaces.
        </p>
      </div>

      <OperationsOverview />

      <section aria-labelledby="workspaces-heading" className="space-y-4">
        <h2
          id="workspaces-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          Operator Workspaces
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
                    <span>{item.label}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    />
                  </CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <span className="text-xs font-medium text-muted-foreground">
                    Open workspace
                  </span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
