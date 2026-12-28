"use client";

import { useState } from "react";
import type { AnalyticsDailyPoint } from "@openbase/contracts";
import { useLocale, useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatLocalDate, formatMoney, formatNumber } from "@/lib/formatters";

export interface AnalyticsTrendChartProps {
  readonly series: readonly AnalyticsDailyPoint[];
  readonly currency: string;
}

const CHART_WIDTH = 720;
const CHART_HEIGHT = 220;
const PADDING_TOP = 16;
const PADDING_BOTTOM = 28;
const PADDING_LEFT = 54;
const PADDING_RIGHT = 8;

export function AnalyticsTrendChart({
  series,
  currency,
}: AnalyticsTrendChartProps) {
  const t = useTranslations("analytics.trend");
  const locale = useLocale();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  if (series.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        </CardContent>
      </Card>
    );
  }

  const revenues = series.map((point) => Number(point.grossRevenue) || 0);
  const profits = series.map(
    (point) => Number(point.estimatedGrossProfit) || 0,
  );
  const rawMaxVal = Math.max(
    1,
    ...revenues,
    ...profits.map((v) => Math.max(0, v)),
  );
  const magnitude = 10 ** Math.floor(Math.log10(rawMaxVal));
  const normalized = rawMaxVal / magnitude;
  const niceFactor =
    normalized <= 1
      ? 1
      : normalized <= 2
        ? 2
        : normalized <= 2.5
          ? 2.5
          : normalized <= 5
            ? 5
            : 10;
  const maxVal = niceFactor * magnitude;
  const minProfit = Math.min(0, ...profits);
  const valueSpan = Math.max(1, maxVal - minProfit);

  const innerW = CHART_WIDTH - PADDING_LEFT - PADDING_RIGHT;
  const innerH = CHART_HEIGHT - PADDING_TOP - PADDING_BOTTOM;
  const stepX = innerW / series.length;
  const barW = Math.max(2, Math.min(28, stepX * 0.68));
  const toY = (value: number): number =>
    PADDING_TOP + ((maxVal - value) / valueSpan) * innerH;
  const zeroY = toY(0);

  const profitPoints = series
    .map((point, index) => {
      const cx = PADDING_LEFT + index * stepX + stepX / 2;
      const cy = toY(Number(point.estimatedGrossProfit) || 0);
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(" ");

  const activeIndex =
    selectedIndex !== null && selectedIndex < series.length
      ? selectedIndex
      : series.length - 1;
  const activePoint = series[activeIndex];
  const labelInterval = series.length <= 10 ? 1 : series.length <= 31 ? 5 : 14;
  const yTicks = [maxVal, maxVal / 2, 0];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-xs bg-primary/70"
            />
            <span>{t("grossLegend")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-3.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
            />
            <span>{t("profitLegend")}</span>
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            role="img"
            aria-label={t("title")}
            className="h-56 w-full min-w-[360px]"
          >
            {yTicks.map((tick) => {
              const tickY = toY(tick);
              return (
                <g key={tick}>
                  <line
                    x1={PADDING_LEFT}
                    y1={tickY}
                    x2={CHART_WIDTH - PADDING_RIGHT}
                    y2={tickY}
                    className={
                      tick === 0 ? "stroke-border" : "stroke-border/50"
                    }
                    strokeDasharray={tick === 0 ? undefined : "3 3"}
                    strokeWidth={1}
                  />
                  <text
                    x={PADDING_LEFT - 8}
                    y={tickY + 3}
                    textAnchor="end"
                    className="fill-muted-foreground text-[10px] tabular-nums"
                  >
                    {formatNumber(Math.round(tick), locale)}
                  </text>
                </g>
              );
            })}

            {series.map((point, index) => {
              const rev = Number(point.grossRevenue) || 0;
              const x = PADDING_LEFT + index * stepX + (stepX - barW) / 2;
              const y = toY(rev);
              const height = Math.max(0, zeroY - y);
              const isHighlighted = activeIndex === index;
              const showLabel =
                index === 0 ||
                index === series.length - 1 ||
                index % labelInterval === 0;
              const axisDate = new Intl.DateTimeFormat(locale, {
                day: "numeric",
                month: "short",
              }).format(new Date(`${point.date}T12:00:00`));

              return (
                <g
                  key={point.date}
                  tabIndex={0}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onFocus={() => setSelectedIndex(index)}
                  onClick={() => setSelectedIndex(index)}
                  className="cursor-pointer outline-none"
                >
                  <rect
                    x={PADDING_LEFT + index * stepX}
                    y={PADDING_TOP}
                    width={stepX}
                    height={innerH}
                    fill="transparent"
                  />
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={height}
                    rx={2}
                    className={
                      isHighlighted
                        ? "fill-primary transition-colors"
                        : "fill-primary/55 transition-colors hover:fill-primary/80"
                    }
                  />
                  {showLabel ? (
                    <text
                      x={PADDING_LEFT + index * stepX + stepX / 2}
                      y={CHART_HEIGHT - 8}
                      textAnchor="middle"
                      className="fill-muted-foreground text-[10px] tabular-nums"
                    >
                      {axisDate}
                    </text>
                  ) : null}
                </g>
              );
            })}

            <polyline
              fill="none"
              points={profitPoints}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="pointer-events-none stroke-emerald-600 dark:stroke-emerald-400"
            />
          </svg>
        </div>

        {activePoint ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs tabular-nums">
            <span className="font-medium text-foreground">
              {formatLocalDate(`${activePoint.date}T12:00:00`, locale)}
            </span>
            <div className="flex flex-wrap items-center gap-4 text-muted-foreground">
              <span>
                {t("ordersValue", { count: activePoint.ordersCount })}
              </span>
              <span>
                {t("grossLegend")}:{" "}
                <strong className="text-foreground">
                  {formatMoney(activePoint.grossRevenue, currency, locale)}
                </strong>
              </span>
              <span>
                {t("profitLegend")}:{" "}
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {formatMoney(
                    activePoint.estimatedGrossProfit,
                    currency,
                    locale,
                  )}
                </strong>
              </span>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
