"use client";

import { useState } from "react";
import { CircleHelp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { SalesDashboard } from "@openbase/contracts";
import { apiRequest } from "@/lib/api/client";

const periods = [
  "monthToDate",
  "week",
  "monthAgo",
  "today",
  "yesterday",
] as const;

const periodHelpKeys = {
  monthToDate: "monthToDateHelp",
  week: "weekHelp",
  monthAgo: "monthAgoHelp",
  today: "todayHelp",
  yesterday: "yesterdayHelp",
} as const;

type Period = (typeof periods)[number];
type Metric = "gross" | "orders";

function channel(provider: string) {
  return [
    "WWW",
    "WEB",
    "WEBSITE",
    "WOOCOMMERCE",
    "SHOPIFY",
    "PRESTASHOP",
  ].includes(provider)
    ? "WWW"
    : provider;
}

export function SalesOverview() {
  const t = useTranslations("sales");
  const locale = useLocale();
  const [selectedCurrency, setCurrency] = useState("PLN");
  const [metric, setMetric] = useState<Metric>("gross");
  const { data, isError, refetch } = useQuery({
    queryKey: ["sales-dashboard"],
    queryFn: ({ signal }) =>
      apiRequest<SalesDashboard>("/v1/orders/dashboard", { signal }),
    refetchInterval: 60000,
  });

  const currencies = Array.from(
    new Set(data?.periodTotals.map((row) => row.currency)),
  ).sort();
  const currency = currencies.includes(selectedCurrency)
    ? selectedCurrency
    : (currencies[0] ?? "PLN");
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  }).format;
  const count = new Intl.NumberFormat(locale).format;
  const axisFormat =
    metric === "gross"
      ? new Intl.NumberFormat(locale, {
          notation: "compact",
          maximumFractionDigits: 1,
        }).format
      : count;
  const periodRows =
    data?.periodTotals.filter((row) => row.currency === currency) ?? [];
  const chartRows =
    data?.buckets.filter((row) => row.currency === currency) ?? [];
  const channels = new Set([
    "ALLEGRO",
    "ERLI",
    "WWW",
    ...(data?.accounts.map((account) => channel(account.provider)) ?? []),
  ]);
  const hour = data
    ? Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/Warsaw",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(new Date(data.asOf)),
      )
    : 0;
  const hours = Array.from({ length: hour + 1 }, (_, index) => index);

  function series(today: boolean) {
    let value = 0;
    return hours.map((selectedHour) => {
      const selectedRows = chartRows.filter(
        (row) => row.hour === selectedHour && row.today === today,
      );
      value += selectedRows.reduce((sum, row) => sum + row[metric], 0);
      return value;
    });
  }

  const lines = [series(true), series(false)];
  const max = Math.max(1, ...lines.flat()) * 1.12;
  const plot = { left: 92, right: 884, top: 18, bottom: 270 };
  const plotWidth = plot.right - plot.left;
  const plotHeight = plot.bottom - plot.top;
  const chartHours = Math.max(hour, 1);
  const xTicks = Array.from(
    new Set([0, 6, 12, 18, hour].filter((tick) => tick <= hour)),
  );
  const yTicks = Array.from({ length: 5 }, (_, index) => (max * index) / 4);

  function tableRow(
    label: string,
    subset: SalesDashboard["periodTotals"],
    nested = false,
    key = label,
  ) {
    return (
      <tr
        key={key}
        className={
          nested
            ? "border-t border-dashed text-muted-foreground"
            : "border-t bg-muted/40 font-semibold"
        }
      >
        <th
          scope="row"
          className={
            nested ? "py-2 pl-7 text-left font-normal" : "py-4 pl-3 text-left"
          }
        >
          {label}
        </th>
        {periods.map((period) => {
          const value = subset.reduce(
            (sum, row) => (row.period === period ? sum + row[metric] : sum),
            0,
          );
          return (
            <td key={period}>
              {metric === "gross" ? money(value) : count(value)}
            </td>
          );
        })}
      </tr>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1">
          {(["gross", "orders"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={metric === key}
              className={
                metric === key
                  ? "rounded border bg-primary px-3 py-1.5 text-primary-foreground"
                  : "rounded border px-3 py-1.5"
              }
              onClick={() => setMetric(key)}
            >
              {t(key)}
            </button>
          ))}
        </div>
        {currencies.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            {t("currency")}
            <select
              className="rounded border bg-background p-2"
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            >
              {currencies.map((availableCurrency) => (
                <option key={availableCurrency}>{availableCurrency}</option>
              ))}
            </select>
          </label>
        )}
        {data && (
          <small className="ml-auto text-muted-foreground">
            {t("until", {
              time: new Intl.DateTimeFormat(locale, {
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
              }).format(new Date(data.asOf)),
            })}
          </small>
        )}
      </div>

      {!data ? (
        <p role="status">
          {isError ? (
            <button onClick={() => void refetch()}>{t("retry")}</button>
          ) : (
            t("loading")
          )}
        </p>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] whitespace-nowrap text-right text-sm tabular-nums [&_td]:px-3">
                <thead className="bg-background">
                  <tr>
                    <th scope="col" className="p-3 text-left">
                      {t("channel")}
                    </th>
                    {periods.map((period: Period) => {
                      const help = t(periodHelpKeys[period]);
                      return (
                        <th scope="col" key={period} className="p-3 align-top">
                          <span className="inline-flex items-center gap-1.5">
                            {t(period)}
                            <button
                              type="button"
                              aria-label={help}
                              title={help}
                              className="text-muted-foreground hover:text-foreground focus-visible:rounded-sm"
                            >
                              <CircleHelp
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            </button>
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {tableRow(t("all"), periodRows)}
                  {Array.from(channels).flatMap((provider) => {
                    const accounts = data.accounts.filter(
                      (account) => channel(account.provider) === provider,
                    );
                    const accountIds = new Set(
                      accounts.map((account) => account.id),
                    );
                    const label =
                      provider === "WWW"
                        ? t("website")
                        : provider === "ALLEGRO"
                          ? "Allegro"
                          : provider === "ERLI"
                            ? "Erli"
                            : provider;
                    return [
                      tableRow(
                        label,
                        periodRows.filter((row) => accountIds.has(row.account)),
                      ),
                      ...accounts.map((account) =>
                        tableRow(
                          account.name,
                          periodRows.filter(
                            (row) => row.account === account.id,
                          ),
                          true,
                          account.id,
                        ),
                      ),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-5 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{t("trend")}</h2>
                <p className="text-sm text-muted-foreground">
                  {t("trendDescription")}
                </p>
              </div>
              <div className="flex items-center gap-4 text-sm">
                <span className="inline-flex items-center gap-2">
                  <span className="h-0.5 w-5 bg-primary" aria-hidden="true" />
                  {t("today")}
                </span>
                <span className="inline-flex items-center gap-2">
                  <span
                    className="h-0.5 w-5 border-t-2 border-dashed border-muted-foreground"
                    aria-hidden="true"
                  />
                  {t("yesterday")}
                </span>
              </div>
            </div>
            <div className="mt-5 overflow-x-auto">
              <svg
                viewBox="0 0 900 320"
                className="h-64 min-w-[680px] w-full md:h-80 md:min-w-0"
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={t("trendDescription")}
              >
                {yTicks.map((tick, index) => {
                  const y = plot.bottom - (plotHeight * index) / 4;
                  return (
                    <g key={index}>
                      <line
                        x1={plot.left}
                        x2={plot.right}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        strokeOpacity="0.12"
                        strokeDasharray={index === 0 ? undefined : "3 5"}
                        vectorEffect="non-scaling-stroke"
                      />
                      <text
                        x={plot.left - 12}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-muted-foreground text-[12px]"
                      >
                        {axisFormat(tick)}
                      </text>
                    </g>
                  );
                })}
                {xTicks.map((tick) => {
                  const x = plot.left + (plotWidth * tick) / chartHours;
                  return (
                    <g key={tick}>
                      <line
                        x1={x}
                        x2={x}
                        y1={plot.top}
                        y2={plot.bottom}
                        stroke="currentColor"
                        strokeOpacity="0.08"
                        strokeDasharray="3 5"
                        vectorEffect="non-scaling-stroke"
                      />
                      <text
                        x={x}
                        y={plot.bottom + 27}
                        textAnchor={
                          tick === 0
                            ? "start"
                            : tick === hour
                              ? "end"
                              : "middle"
                        }
                        className="fill-muted-foreground text-[12px]"
                      >
                        {`${String(tick).padStart(2, "0")}:00`}
                      </text>
                    </g>
                  );
                })}
                {lines.map((line, lineIndex) => (
                  <g key={lineIndex}>
                    <polyline
                      points={line
                        .map((value, index) => {
                          const x =
                            plot.left + (plotWidth * index) / chartHours;
                          const y = plot.bottom - (plotHeight * value) / max;
                          return `${x},${y}`;
                        })
                        .join(" ")}
                      fill="none"
                      stroke={
                        lineIndex ? "var(--muted-foreground)" : "var(--primary)"
                      }
                      strokeDasharray={lineIndex ? "7 6" : undefined}
                      strokeWidth={lineIndex ? 2 : 3}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {!lineIndex &&
                      line.map((value, index) => {
                        if (index % 3 !== 0 && index !== line.length - 1) {
                          return null;
                        }
                        return (
                          <circle
                            key={index}
                            cx={plot.left + (plotWidth * index) / chartHours}
                            cy={plot.bottom - (plotHeight * value) / max}
                            r="3.5"
                            fill="var(--primary)"
                          />
                        );
                      })}
                  </g>
                ))}
              </svg>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">{t("rising")}</h2>
            {data.rising ? (
              <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <strong>{data.rising.name}</strong>
                <span className="text-sm text-muted-foreground">
                  {data.rising.sku} ·{" "}
                  {t("growth", {
                    current: data.rising.current,
                    previous: data.rising.previous,
                    delta: data.rising.current - data.rising.previous,
                  })}
                </span>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("noGrowth")}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
