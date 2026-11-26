"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Database,
  RefreshCw,
  Server,
  Workflow,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getHealthReady,
  type HealthCheckDetail,
  type HealthCheckStatus,
} from "@/lib/api/health";
import { isApiProblemError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/query-keys";
import { StatusBadge, type StatusTone } from "./status-badge";

function mapCheckTone(status: HealthCheckStatus): StatusTone {
  switch (status) {
    case "ok":
      return "success";
    case "error":
      return "danger";
    case "unconfigured":
      return "neutral";
  }
}

export function OperationsOverview() {
  const t = useTranslations("overview");
  const locale = useLocale();
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: queryKeys.health.ready(),
    queryFn: ({ signal }) => getHealthReady(signal),
    refetchInterval: 30_000,
    retry: 1,
  });

  const apiTone: StatusTone = error
    ? "danger"
    : data?.status === "ready"
      ? "success"
      : data?.status === "degraded"
        ? "warning"
        : "danger";

  const apiLabel = error
    ? t("status.unreachable")
    : data?.status === "ready"
      ? t("status.ready")
      : data?.status === "degraded"
        ? t("status.degraded")
        : t("status.unavailable");

  const mapCheckLabel = (status: HealthCheckStatus): string => {
    switch (status) {
      case "ok":
        return t("status.operational");
      case "error":
        return t("status.error");
      case "unconfigured":
        return t("status.unconfigured");
    }
  };

  const formatLatency = (detail: HealthCheckDetail | undefined): string => {
    if (!detail || detail.latencyMs === undefined) {
      return t("latencyNotReported");
    }
    return t("latencyMs", { ms: detail.latencyMs });
  };

  const formatLastChecked = (iso: string | undefined): string => {
    if (!iso) {
      return t("notYetChecked");
    }
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return iso;
    }
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(date);
  };

  const errorMessage = error
    ? isApiProblemError(error)
      ? (error.detail ?? error.title)
      : error instanceof Error
        ? error.message
        : t("apiNotRespondingTitle")
    : undefined;

  return (
    <section aria-labelledby="readiness-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="readiness-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            {t("readinessHeading")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("readinessDescription")} (
            <code className="font-mono text-xs">/api/proxy/health/ready</code>).
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            aria-live="polite"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {t("lastChecked", { value: formatLastChecked(data?.timestamp) })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void refetch();
            }}
            disabled={isFetching}
          >
            <RefreshCw
              aria-hidden="true"
              className={isFetching ? "size-3.5 animate-spin" : "size-3.5"}
            />
            <span>{t("refreshStatus")}</span>
          </Button>
        </div>
      </div>

      {isPending ? (
        <div aria-busy="true" className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-36 rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <CardTitle className="text-sm font-medium">
                  {t("services.api")}
                </CardTitle>
              </div>
              <StatusBadge label={apiLabel} tone={apiTone} />
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="text-sm text-muted-foreground">
                {errorMessage ?? t("apiHealthyDescription")}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <CardTitle className="text-sm font-medium">
                  {t("services.database")}
                </CardTitle>
              </div>
              <StatusBadge
                label={
                  data
                    ? mapCheckLabel(data.checks.database.status)
                    : t("status.unknown")
                }
                tone={
                  data ? mapCheckTone(data.checks.database.status) : "neutral"
                }
              />
            </CardHeader>
            <CardContent className="space-y-1">
              <CardDescription className="tabular-nums">
                {t("latency", { value: formatLatency(data?.checks.database) })}
              </CardDescription>
              {data?.checks.database.error ? (
                <p className="text-xs text-destructive">
                  {data.checks.database.error}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Workflow
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <CardTitle className="text-sm font-medium">
                  {t("services.temporal")}
                </CardTitle>
              </div>
              <StatusBadge
                label={
                  data
                    ? mapCheckLabel(data.checks.temporal.status)
                    : t("status.unknown")
                }
                tone={
                  data ? mapCheckTone(data.checks.temporal.status) : "neutral"
                }
              />
            </CardHeader>
            <CardContent className="space-y-1">
              <CardDescription className="tabular-nums">
                {t("latency", { value: formatLatency(data?.checks.temporal) })}
              </CardDescription>
              {data?.checks.temporal.error ? (
                <p className="text-xs text-destructive">
                  {data.checks.temporal.error}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      )}

      {error ? (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex items-start gap-3 py-4">
            <Activity
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <div className="space-y-1 text-sm">
              <p className="font-medium text-foreground">
                {t("apiNotRespondingTitle")}
              </p>
              <p className="text-muted-foreground">
                {t("apiNotRespondingHint")}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}
