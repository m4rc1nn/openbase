"use client";
import { useState } from "react";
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
type Bucket = SalesDashboard["buckets"][number];
function totals(rows: Bucket[], today: boolean) {
  const selected = rows.filter((row) => row.today === today);
  const gross = selected.reduce((sum, row) => sum + row.gross, 0);
  const orders = selected.reduce((sum, row) => sum + row.orders, 0);
  return { gross, orders, average: orders ? gross / orders : 0 };
}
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
const panel = "rounded-xl border bg-card p-5 space-y-4";
export function SalesOverview() {
  const t = useTranslations("sales");
  const locale = useLocale();
  const [compare, setCompare] = useState("week");
  const [selectedCurrency, setCurrency] = useState("PLN");
  const [metric, setMetric] = useState<"gross" | "orders">("gross");
  const { data, isError, refetch } = useQuery({
    queryKey: ["sales-dashboard", compare],
    queryFn: ({ signal }) =>
      apiRequest<SalesDashboard>("/v1/orders/dashboard", {
        query: { compare },
        signal,
      }),
    refetchInterval: 60000,
  });
  const currencies = Array.from(
    new Set(data?.periodTotals.map((row) => row.currency)),
  ).sort();
  const currency = currencies.includes(selectedCurrency)
    ? selectedCurrency
    : (currencies[0] ?? "PLN");
  const money = new Intl.NumberFormat(locale, { style: "currency", currency })
    .format;
  const count = new Intl.NumberFormat(locale).format;
  const rows = data?.buckets.filter((row) => row.currency === currency) ?? [];
  const periodRows =
    data?.periodTotals.filter((row) => row.currency === currency) ?? [];
  const current = totals(rows, true),
    previous = totals(rows, false);
  const channels = new Set([
    "ALLEGRO",
    "ERLI",
    "WWW",
    ...(data?.accounts.map((a) => channel(a.provider)) ?? []),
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
  const hours = Array.from({ length: hour + 1 }, (_, i) => i);
  function series(today: boolean) {
    let value = 0;
    return hours.map((h) => {
      value += totals(
        rows.filter((row) => row.hour === h),
        today,
      )[metric];
      return value;
    });
  }
  const lines = [series(true), series(false)];
  const max = Math.max(1, ...lines.flat());
  function tableRow(
    label: string,
    subset: SalesDashboard["periodTotals"],
    nested = false,
    key = label,
  ) {
    const format = metric === "gross" ? money : count;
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
        {periods.map((period) => (
          <td key={period}>
            {format(
              subset.reduce(
                (sum, row) => (row.period === period ? sum + row[metric] : sum),
                0,
              ),
            )}
          </td>
        ))}
      </tr>
    );
  }
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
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
        <label>
          {t("compare")}{" "}
          <select
            className="rounded border bg-background p-2"
            value={compare}
            onChange={(e) => setCompare(e.target.value)}
          >
            <option value="week">{t("week")}</option>
            <option value="yesterday">{t("yesterday")}</option>
          </select>
        </label>
        {currencies.length > 1 && (
          <label>
            {t("currency")}{" "}
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
        {data && (
          <small>
            {t("until", {
              time: new Intl.DateTimeFormat(locale, {
                timeZone: "Europe/Warsaw",
                hour: "2-digit",
                minute: "2-digit",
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
          <div className={panel}>
            <h2 className="font-semibold">{t("channels")}</h2>
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right text-sm tabular-nums [&_td]:px-3">
                <thead>
                  <tr>
                    <th scope="col" className="p-3 text-left">
                      {t("channel")}
                    </th>
                    {periods.map((period) => {
                      const date = new Intl.DateTimeFormat(locale, {
                        day: "2-digit",
                        month: "2-digit",
                        timeZone: "UTC",
                      });
                      const start = date.format(new Date(data.dates[period]));
                      return (
                        <th scope="col" key={period} className="p-3">
                          {t(period)}
                          <small className="block font-normal text-muted-foreground">
                            {period === "monthToDate"
                              ? start +
                                " – " +
                                date.format(new Date(data.dates.today))
                              : start}
                          </small>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {tableRow(t("all"), periodRows)}
                  {Array.from(channels).flatMap((provider) => {
                    const accounts = data.accounts.filter(
                      (a) => channel(a.provider) === provider,
                    );
                    const ids = new Set(accounts.map((a) => a.id));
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
                        periodRows.filter((r) => ids.has(r.account)),
                      ),
                      ...accounts.map((a) =>
                        tableRow(
                          a.name,
                          periodRows.filter((r) => r.account === a.id),
                          true,
                          a.id,
                        ),
                      ),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {(["gross", "orders", "average"] as const).map((key) => {
              const format = key === "orders" ? count : money;
              return (
                <div key={key} className={panel}>
                  <h2>{t(key)}</h2>
                  <strong className="text-3xl tabular-nums">
                    {format(current[key])}
                  </strong>
                  <p className="text-sm text-muted-foreground">
                    {t("before")} {format(previous[key])} · Δ{" "}
                    {format(current[key] - previous[key])}
                  </p>
                </div>
              );
            })}
          </div>
          <div className={panel}>
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-semibold">{t("trend")}</h2>
            </div>
            <div className="text-sm">
              {t("scale", {
                value: metric === "gross" ? money(max) : count(max),
              })}
            </div>
            <svg
              viewBox="0 0 640 120"
              className="w-full h-36"
              preserveAspectRatio="none"
              role="img"
              aria-label={t("trend")}
            >
              {lines.map((line, i) => (
                <polyline
                  key={i}
                  points={[
                    "0,116",
                    ...line.map(
                      (v, h) =>
                        `${((h + 1) * 638) / hours.length},${116 - (112 * v) / max}`,
                    ),
                  ].join(" ")}
                  fill="none"
                  stroke={i ? "currentColor" : "var(--primary)"}
                  strokeDasharray={i ? "5 5" : undefined}
                  strokeWidth={i ? 2 : 3}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            <div className="flex justify-between text-xs">
              <span>00:00</span>
              <span>
                {t("today")} ━ · {t(compare === "week" ? "week" : "yesterday")}{" "}
                ┄
              </span>
              <span>
                {new Intl.DateTimeFormat(locale, {
                  timeZone: "Europe/Warsaw",
                  hour: "2-digit",
                  minute: "2-digit",
                }).format(new Date(data.asOf))}
              </span>
            </div>
          </div>
          <div className={panel}>
            <h2 className="font-semibold">{t("rising")}</h2>
            {data.rising ? (
              <>
                <strong>{data.rising.name}</strong>
                <p>
                  {data.rising.sku} ·{" "}
                  {t("growth", {
                    current: data.rising.current,
                    previous: data.rising.previous,
                    delta: data.rising.current - data.rising.previous,
                  })}
                </p>
              </>
            ) : (
              <p>{t("noGrowth")}</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
