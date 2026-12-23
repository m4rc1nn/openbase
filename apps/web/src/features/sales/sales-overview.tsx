"use client";
import { Package } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations, useNow } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { SalesReport } from "@openbase/contracts";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";
import { periods, range, shift, totals } from "./report";

const control =
  "min-h-10 max-w-full rounded-lg border bg-background px-3 text-sm";
const card = "min-w-0 rounded-xl border bg-card p-4 shadow-sm";
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Warsaw",
});
export function SalesOverview({
  alerts,
}: {
  alerts?: (queue?: SalesReport["queue"]) => ReactNode;
}) {
  const t = useTranslations("sales");
  const today = calendar.format(useNow({ updateInterval: 60000 }));
  const [period, setPeriod] = useState("today");
  const [custom, setCustom] = useState({ from: today, to: today });
  const [provider, setProvider] = useState("");
  const [account, setAccount] = useState("");
  const { from, to } = range(period, today, custom);
  const days = 1 + (Date.parse(to) - Date.parse(from)) / 86400000;
  const valid = days >= 1 && days <= 366 && from >= "0002-01-01" && to <= today;
  const query = {
    from,
    to,
    provider: provider || undefined,
    integrationId: account || undefined,
  };
  const report = useQuery({
    queryKey: [...queryKeys.orders.all(), "sales", query],
    queryFn: ({ signal }) =>
      apiRequest<SalesReport>("/v1/orders/dashboard", { query, signal }),
    enabled: valid,
    refetchInterval: 60000,
    retry: 1,
    placeholderData: (old) => old,
  });
  const accounts = report.data?.accounts ?? [];
  const currencies = [
    ...new Set(
      [
        ...(report.data?.buckets ?? []),
        ...(report.data?.comparisons ?? []),
      ].map((b) => b.currency),
    ),
  ].sort();
  return (
    <section className="space-y-4" aria-labelledby="sales-heading">
      <div className="flex flex-wrap items-center gap-2">
        <h1
          className="mr-auto text-2xl font-semibold tracking-tight"
          id="sales-heading"
        >
          {t("title")}
        </h1>
        <select
          aria-label={t("period")}
          className={control}
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          {periods.map((p) => (
            <option key={p} value={p}>
              {t(p)}
            </option>
          ))}
        </select>
        <select
          className={control}
          aria-label={t("channels")}
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setAccount("");
          }}
        >
          <option value="">{t("channels")}</option>
          {[...new Set(accounts.map((a) => a.provider))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          className={control}
          aria-label={t("accounts")}
          value={account}
          onChange={(e) => setAccount(e.target.value)}
        >
          <option value="">{t("accounts")}</option>
          {accounts
            .filter((a) => !provider || provider === a.provider)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </div>
      {period === "custom" && (
        <div className="flex flex-wrap gap-3">
          {(["from", "to"] as const).map((field) => (
            <label key={field}>
              {t(field)}{" "}
              <input
                className={control}
                type="date"
                max={today}
                value={custom[field]}
                onChange={(e) =>
                  setCustom({ ...custom, [field]: e.target.value })
                }
              />
            </label>
          ))}
        </div>
      )}
      {alerts?.(report.data?.queue)}
      {!valid ? (
        <p role="alert">{t("invalid")}</p>
      ) : report.isError ? (
        <button className={control} onClick={() => void report.refetch()}>
          {t("retry")}
        </button>
      ) : !report.data || report.isPlaceholderData ? (
        <p role="status">{t("loading")}</p>
      ) : (
        <>
          {period !== "today" && (
            <p className="text-sm text-muted-foreground">
              {from} – {to} · {t("previous")} {shift(from, -days)} –{" "}
              {shift(from, -1)}
            </p>
          )}
          {currencies.length === 0 && <p className={card}>{t("empty")}</p>}
          {currencies.map(
            (currency) =>
              report.data && (
                <Results
                  key={currency}
                  currency={currency}
                  days={days}
                  from={from}
                  live={period === "today" || (from === today && days === 1)}
                  data={report.data}
                />
              ),
          )}
        </>
      )}
    </section>
  );
}

function Results({
  live,
  currency,
  days,
  from,
  data,
}: {
  live: boolean;
  currency: string;
  days: number;
  from: string;
  data: SalesReport;
}) {
  const t = useTranslations("sales");
  const locale = useLocale();
  const [metric, setMetric] = useState<"gross" | "orders">("gross");
  const money = (n: number) =>
    n.toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) +
    " " +
    currency;
  const rows = (data.buckets ?? []).filter((b) => b.currency === currency);
  const current = rows.filter((b) => !b.previous);
  const previous = rows.filter((b) => b.previous);
  const now = totals(current),
    before = totals(previous);
  const comparisons = (data.comparisons ?? []).filter(
    (r) => r.currency === currency,
  );
  const compare = (period: string) =>
    comparisons
      .filter((r) => r.period === period)
      .reduce(
        (a, r) => ({ gross: a.gross + r.gross, orders: a.orders + r.orders }),
        { gross: 0, orders: 0 },
      );
  const trend = (a: number, b: number) =>
    b > 0 ? (
      <span
        className={
          a < b
            ? "text-rose-600 dark:text-rose-400"
            : "text-emerald-700 dark:text-emerald-400"
        }
      >
        {(a / b - 1).toLocaleString(locale, {
          style: "percent",
          maximumFractionDigits: 1,
          signDisplay: "exceptZero",
        })}
      </span>
    ) : null;
  const products = (data.products ?? []).filter((p) => p.currency === currency);
  const growth = products
    .filter((p) => p.prior > 0 && p.units > p.prior)
    .sort((a, b) => b.units / b.prior - a.units / a.prior);
  const accounts = (data.accounts ?? [])
    .map((a) => ({
      ...a,
      ...totals(current.filter((r) => r.account === a.id)),
      prior: totals(previous.filter((r) => r.account === a.id)).gross,
    }))
    .filter((a) => a.orders || a.prior)
    .sort((a, b) => b.gross - a.gross);
  const time = (
    data.asOf ??
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Warsaw",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date())
  ).slice(-5);
  const hour = Number(time.slice(0, 2));
  const labels = live
    ? [t("today"), t("yesterday"), t("weekAgo")]
    : [t("selected"), t("previous")];
  const lines = [
    current,
    previous,
    ...(live ? [comparisons.filter((r) => r.period === "weekAgo")] : []),
  ];
  const series = Array.from(
    { length: live ? hour + 1 : days === 1 ? 24 : days },
    (_, i) => ({
      label:
        days === 1
          ? live && i === hour
            ? time
            : String(i + 1).padStart(2, "0") + ":00"
          : shift(from, i).slice(5),
      values: lines.map((line) =>
        line.filter((r) => r.slot === i).reduce((sum, r) => sum + r[metric], 0),
      ),
    }),
  );
  if (live) {
    const running = lines.map(() => 0);
    for (const point of series)
      point.values = point.values.map(
        (n, i) => (running[i] = (running[i] ?? 0) + n),
      );
    series.unshift({ label: "00:00", values: lines.map(() => 0) });
  }
  const display = (n: number) => (metric === "gross" ? money(n) : String(n));
  const month = compare("thisMonth");
  const periods = [
    { label: t("today"), sum: now, delta: trend(now.gross, before.gross) },
    { label: t("yesterday"), sum: before },
    { label: t("weekAgo"), sum: compare("weekAgo") },
    { label: t("monthAgo"), sum: compare("monthAgo") },
    {
      label: t("thisMonth"),
      sum: month,
      delta: trend(month.gross, compare("priorMonth").gross),
    },
  ];
  return (
    <div className="space-y-4">
      <div className={card} title={t("note")}>
        {live ? (
          <div className="grid grid-cols-2 gap-y-4 lg:grid-cols-5 lg:divide-x">
            {periods.map((p, i) => (
              <div key={p.label} className="min-w-0 px-3 first:pl-0">
                <div className="text-sm text-muted-foreground">{p.label}</div>
                <strong
                  className={
                    "my-1 block text-xl tracking-tight tabular-nums xl:text-2xl " +
                    (i === 0 ? "text-primary" : "")
                  }
                >
                  {money(p.sum.gross)}
                </strong>
                <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                  {t("count", { count: p.sum.orders })} {p.delta}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {(["gross", "orders", "average", "units"] as const).map((k) => (
              <div key={k}>
                <span className="text-sm text-muted-foreground">{t(k)}</span>
                <strong className="block text-xl">
                  {k === "gross" || k === "average" ? money(now[k]) : now[k]}
                </strong>
                {trend(now[k], before[k])}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {labels.map((l, i) => (
            <span className="flex items-center gap-2" key={l}>
              <span
                className="w-5 border-t-[3px]"
                style={{
                  borderColor: colors[i],
                  borderStyle: i === 2 ? "dashed" : "solid",
                  borderWidth: "3px 0 0",
                }}
              />
              {l}
            </span>
          ))}
          <div className="ml-auto flex rounded-lg bg-muted p-1">
            {(["gross", "orders"] as const).map((k) => (
              <button
                key={k}
                className="rounded-md px-3 py-1 aria-pressed:bg-background aria-pressed:shadow-sm"
                aria-pressed={metric === k}
                onClick={() => setMetric(k)}
              >
                {t(k)}
              </button>
            ))}
          </div>
        </div>
        <Chart
          series={series}
          labels={labels}
          display={display}
          metric={metric}
        />
      </div>
      <div className={card}>
        <h2 className="text-lg font-semibold">{t("stores")}</h2>
        <div className="overflow-auto">
          <table className="w-full min-w-[560px] text-right text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                {[
                  t("store"),
                  t("gross"),
                  t("orders"),
                  t("average"),
                  live ? t("vsYesterday") : t("change"),
                ].map((label) => (
                  <th key={label} className="py-2 font-normal first:text-left">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="py-2 text-left">
                    {a.provider} · {a.name}
                  </td>
                  <td className="font-semibold">{money(a.gross)}</td>
                  <td>{a.orders}</td>
                  <td>{money(a.average)}</td>
                  <td>{trend(a.gross, a.prior) ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className="mt-2 text-sm text-muted-foreground">
          <summary className="cursor-pointer">{t("details")}</summary>
          <div className="my-2 flex flex-wrap gap-5">
            {t("average")} {money(now.average)} · {t("units")} {now.units} ·{" "}
            {t("unpaid")} {money(now.unpaid)} · {t("cancelled")}{" "}
            {money(now.cancelled)}
          </div>
          {t("note")}
        </details>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {[products, growth].map((list, i) => (
          <div key={i} className={card}>
            <h2 className="mb-2 text-lg font-semibold">
              {i ? t("growth") : t("top")}
            </h2>
            {!list.length && (
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
            )}
            {list.slice(0, 5).map((p) => (
              <div
                key={p.sku + "_" + p.name}
                className="flex items-center gap-3 py-2 text-sm"
              >
                <span className="rounded-lg bg-primary/10 p-2 text-primary">
                  <Package size={17} />
                </span>
                <span className="mr-auto truncate" title={p.name}>
                  {p.name}
                </span>
                <b className="whitespace-nowrap">
                  {t("pieces", { count: p.units })}
                </b>
                <span className="whitespace-nowrap">
                  {i ? trend(p.units, p.prior) : money(p.gross)}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
const colors = ["#6454ef", "#0da596", "#94a3b8"];
function Chart({
  series,
  labels,
  display,
  metric,
}: {
  series: { label: string; values: number[] }[];
  labels: string[];
  display: (v: number) => string;
  metric: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...series.flatMap((p) => p.values));
  const step = Math.ceil(max / 4);
  const x = (i: number) => 110 + (i * 860) / Math.max(1, series.length - 1);
  const y = (n: number) => 183 - (165 * n) / (4 * step);
  const point = active === null ? undefined : series[active];
  return (
    <div className="relative mt-3 overflow-x-auto">
      <svg
        viewBox="0 0 1000 216"
        className="w-full min-w-[690px] text-xs text-muted-foreground"
        role="img"
        aria-label={labels.join(", ")}
        onMouseLeave={() => setActive(null)}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line
              x1="110"
              x2="970"
              y1={y(i * step)}
              y2={y(i * step)}
              stroke="currentColor"
              opacity=".16"
            />
            <text
              x="100"
              y={y(i * step) + 4}
              textAnchor="end"
              fill="currentColor"
            >
              {display(i * step)}
            </text>
          </g>
        ))}
        {labels.map((l, i) => (
          <polyline
            key={l}
            fill="none"
            stroke={colors[i]}
            strokeWidth={i === 0 ? 3.5 : 2.5}
            strokeLinejoin="round"
            strokeDasharray={i === 2 ? "6 5" : undefined}
            points={series
              .map((p, j) => x(j) + "," + y(p.values[i] ?? 0))
              .join(" ")}
          />
        ))}
        {series.map((p, i) => (
          <g key={i}>
            {(i === series.length - 1 ||
              (i % Math.ceil(series.length / 10) === 0 &&
                series.length - 1 - i >= Math.ceil(series.length / 15))) && (
              <text x={x(i)} y="207" textAnchor="middle" fill="currentColor">
                {p.label}
              </text>
            )}
            {active === i && (
              <line
                x1={x(i)}
                x2={x(i)}
                y1="15"
                y2="183"
                stroke="currentColor"
                opacity=".4"
              />
            )}
            {(active === i || i === series.length - 1) &&
              p.values.map((n, j) => (
                <circle key={j} cx={x(i)} cy={y(n)} r="4" fill={colors[j]} />
              ))}
            <rect
              x={x(i) - 430 / (series.length - 1)}
              y="0"
              width={860 / (series.length - 1)}
              height="190"
              fill="transparent"
              onPointerEnter={() => setActive(i)}
              onClick={() => setActive(i)}
            />
          </g>
        ))}
      </svg>
      {point && (
        <div
          className="pointer-events-none absolute top-1 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-sm"
          style={
            (active ?? 0) > series.length / 2
              ? { left: "15%" }
              : { right: "8%" }
          }
        >
          <b>{point.label}</b>
          {point.values.map((n, i) => (
            <div key={i}>
              {labels[i]} · {display(n)}
            </div>
          ))}
        </div>
      )}
      <table className="sr-only">
        <thead>
          <tr>
            <th>{metric === "gross" ? display(0) : ""}</th>
            {labels.map((l) => (
              <th key={l}>{l}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {series.map((p, i) => (
            <tr key={i}>
              <th>{p.label}</th>
              {p.values.map((n, j) => (
                <td key={j}>{display(n)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
