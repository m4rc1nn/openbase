"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AnalyticsPeriod, IntegrationType } from "@openbase/contracts";
import { Download, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { PageHeader } from "@/components/openbase/page-header";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { SegmentedControl } from "@/components/openbase/segmented-control";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { getAnalyticsOverview } from "@/lib/api/analytics";
import { isApiProblemError } from "@/lib/api/errors";
import { downloadCsv, serializeCsv } from "@/lib/csv-export";
import { formatMoney, formatNumber, formatPercent } from "@/lib/formatters";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { AnalyticsTrendChart } from "./analytics-trend-chart";
import { AnalyticsVariantsCard } from "./analytics-variants-card";

const PERIOD_OPTIONS: readonly AnalyticsPeriod[] = [
  AnalyticsPeriod.LAST_7_DAYS,
  AnalyticsPeriod.LAST_30_DAYS,
  AnalyticsPeriod.LAST_90_DAYS,
];

function formatDeltaBadge(
  delta: number | null,
  locale: string,
): { readonly label: string; readonly className: string } | null {
  if (delta === null) return null;
  const sign = delta > 0 ? "+" : "";
  const className =
    delta > 0
      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : delta < 0
        ? "border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300"
        : "";
  return {
    label: `${sign}${formatPercent(delta, locale)}`,
    className,
  };
}

export function AnalyticsDashboard() {
  const t = useTranslations("analytics");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  const [period, setPeriod] = useState<AnalyticsPeriod>(
    AnalyticsPeriod.LAST_30_DAYS,
  );
  const [integrationId, setIntegrationId] = useState<string | undefined>(
    undefined,
  );

  const integrationsQuery = useIntegrationsListQuery();
  const marketplaceIntegrations = (integrationsQuery.data?.data ?? []).filter(
    (item) => item.type === IntegrationType.MARKETPLACE,
  );
  const selectedChannelName = integrationId
    ? (marketplaceIntegrations.find((i) => i.id === integrationId)?.name ??
      t("allChannels"))
    : t("allChannels");

  const analyticsQuery = useQuery({
    queryKey: queryKeys.analytics.overview({ period, integrationId }),
    queryFn: ({ signal }) =>
      getAnalyticsOverview({ period, integrationId }, signal),
    staleTime: 60_000,
  });

  const data = analyticsQuery.data;

  const handleExportCsv = () => {
    if (!data) return;
    const csv = serializeCsv(data.dailySeries, [
      { header: t("csv.date"), accessor: (row) => row.date },
      { header: t("csv.orders"), accessor: (row) => row.ordersCount },
      {
        header: t("csv.grossRevenue", { currency: data.currency }),
        accessor: (row) => row.grossRevenue,
      },
      {
        header: t("csv.estimatedProfit", { currency: data.currency }),
        accessor: (row) => row.estimatedGrossProfit,
      },
    ]);
    downloadCsv(`openbase-analytics-${data.period}.csv`, csv);
  };

  const isForbidden =
    isApiProblemError(analyticsQuery.error) &&
    (analyticsQuery.error.status === 401 ||
      analyticsQuery.error.status === 403);

  const revenueDelta = data
    ? formatDeltaBadge(data.kpis.grossRevenueDeltaPct, locale)
    : null;
  const ordersDelta = data
    ? formatDeltaBadge(data.kpis.ordersCountDeltaPct, locale)
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              ariaLabel={t("periodAria")}
              value={period}
              onChange={setPeriod}
              className="min-h-9 sm:min-h-9"
              options={PERIOD_OPTIONS.map((option) => ({
                value: option,
                label: t(`periods.${option}`),
              }))}
            />

            {marketplaceIntegrations.length > 0 ? (
              <Select
                value={integrationId ?? "ALL"}
                onValueChange={(value) =>
                  setIntegrationId(
                    !value || value === "ALL" ? undefined : value,
                  )
                }
              >
                <SelectTrigger className="h-9 w-full text-xs sm:w-44">
                  <SelectValue>{selectedChannelName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{t("allChannels")}</SelectItem>
                  {marketplaceIntegrations.map((int) => (
                    <SelectItem key={int.id} value={int.id}>
                      {int.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!data}
              onClick={handleExportCsv}
            >
              <Download aria-hidden="true" className="size-3.5" />
              <span>{t("exportCsv")}</span>
            </Button>
          </div>
        }
      />

      {analyticsQuery.isPending ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
          <Skeleton className="h-72 rounded-xl" />
        </div>
      ) : analyticsQuery.error ? (
        <ProblemAlert
          error={analyticsQuery.error}
          operationKind="read"
          showIcon
          className="rounded-xl p-4 text-sm"
          title={isForbidden ? t("permissionDeniedTitle") : undefined}
          action={
            isForbidden ? undefined : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void analyticsQuery.refetch()}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                <span>{tCommon("retry")}</span>
              </Button>
            )
          }
        />
      ) : data ? (
        <>
          {data.excludedCurrenciesCount > 0 ? (
            <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              {t("multiCurrencyNote", {
                currency: data.currency,
                count: data.excludedCurrenciesCount,
              })}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t("kpis.grossSales")}</CardDescription>
                <CardTitle className="flex flex-wrap items-baseline justify-between gap-2 text-2xl tabular-nums">
                  <span>
                    {formatMoney(data.kpis.grossRevenue, data.currency, locale)}
                  </span>
                  {revenueDelta ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[11px] font-medium tabular-nums",
                        revenueDelta.className,
                      )}
                    >
                      {revenueDelta.label}
                    </Badge>
                  ) : null}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {t("kpis.netSalesSubtitle", {
                  amount: formatMoney(
                    data.kpis.netRevenue,
                    data.currency,
                    locale,
                  ),
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t("kpis.ordersAndAov")}</CardDescription>
                <CardTitle className="flex flex-wrap items-baseline justify-between gap-2 text-2xl tabular-nums">
                  <span>{formatNumber(data.kpis.ordersCount, locale)}</span>
                  {ordersDelta ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[11px] font-medium tabular-nums",
                        ordersDelta.className,
                      )}
                    >
                      {ordersDelta.label}
                    </Badge>
                  ) : null}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {t("kpis.aovSubtitle", {
                  aov: formatMoney(
                    data.kpis.averageOrderValue,
                    data.currency,
                    locale,
                  ),
                  units: formatNumber(data.kpis.unitsSold, locale),
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t("kpis.estimatedProfit")}</CardDescription>
                <CardTitle className="flex flex-wrap items-baseline justify-between gap-2 text-2xl tabular-nums">
                  <span>
                    {formatMoney(
                      data.kpis.estimatedGrossProfit,
                      data.currency,
                      locale,
                    )}
                  </span>
                  {data.kpis.estimatedMarginPct !== null ? (
                    <Badge
                      variant="secondary"
                      className="text-[11px] font-medium tabular-nums"
                    >
                      {formatPercent(data.kpis.estimatedMarginPct, locale)}
                    </Badge>
                  ) : null}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {t("kpis.profitCoverageNote", {
                  coverage: formatNumber(data.kpis.costCoveragePct, locale),
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{t("kpis.storageValue")}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(
                    data.kpis.storageCostValue,
                    data.currency,
                    locale,
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
                <div>
                  {t("kpis.storageRetailSubtitle", {
                    retail: formatMoney(
                      data.kpis.storageRetailValue,
                      data.currency,
                      locale,
                    ),
                  })}
                </div>
                <div>
                  {t("kpis.plannedSubtitle", {
                    amount: formatMoney(
                      data.kpis.plannedIncomingCostValue,
                      data.currency,
                      locale,
                    ),
                    count: data.kpis.plannedDeliveriesCount,
                  })}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <AnalyticsTrendChart
              series={data.dailySeries}
              currency={data.currency}
            />

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {t("channels.title")}
                </CardTitle>
                <CardDescription>{t("channels.subtitle")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {data.channels.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("channels.empty")}
                  </p>
                ) : (
                  data.channels.map((ch) => (
                    <div
                      key={ch.integrationId ?? ch.label}
                      className="space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-foreground">
                          {ch.label}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {formatMoney(ch.grossRevenue, data.currency, locale)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.max(2, Math.min(100, ch.sharePct))}%`,
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                        <span>
                          {t("channels.ordersShare", {
                            orders: formatNumber(ch.ordersCount, locale),
                            share: formatNumber(ch.sharePct, locale),
                          })}
                        </span>
                        <span>
                          {t("channels.profitNote", {
                            profit: formatMoney(
                              ch.estimatedGrossProfit,
                              data.currency,
                              locale,
                            ),
                            coverage: formatNumber(ch.costCoveragePct, locale),
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <AnalyticsVariantsCard
            topVariants={data.topVariants}
            restockSoon={data.restockSoon}
            slowStock={data.slowStock}
            currency={data.currency}
          />
        </>
      ) : null}
    </div>
  );
}
