"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getHealthReady, type HealthReadyResponse } from "@/lib/api/health";
import { queryKeys } from "@/lib/query-keys";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { StatusTone } from "./status-badge";

const DOT_CLASS_BY_TONE: Readonly<Record<StatusTone, string>> = {
  success: "bg-emerald-500 dark:bg-emerald-400",
  warning: "bg-amber-500 dark:bg-amber-400",
  danger: "bg-red-500 dark:bg-red-400",
  info: "bg-blue-500 dark:bg-blue-400",
  neutral: "bg-muted-foreground/70",
};

export function HealthIndicator() {
  const t = useTranslations("health");
  const { data, isError, isPending } = useQuery({
    queryKey: queryKeys.health.ready(),
    queryFn: ({ signal }) => getHealthReady(signal),
    refetchInterval: 30_000,
    retry: 1,
  });

  const summary = ((): {
    label: string;
    tone: StatusTone;
    tooltip: string;
    announce: boolean;
  } => {
    if (isPending) {
      return {
        label: t("checkingApi"),
        tone: "neutral",
        tooltip: t("checkingApiTooltip"),
        announce: false,
      };
    }

    if (isError || !data) {
      return {
        label: t("apiUnreachable"),
        tone: "danger",
        tooltip: t("apiUnreachableTooltip"),
        announce: true,
      };
    }

    const tooltip = t("tooltipDetails", {
      database: data.checks.database.status,
      temporal: data.checks.temporal.status,
    });

    const readyData: HealthReadyResponse = data;
    if (readyData.status === "ready") {
      return {
        label: t("systemReady"),
        tone: "success",
        tooltip,
        announce: true,
      };
    }

    if (readyData.status === "degraded") {
      return {
        label: t("systemDegraded"),
        tone: "warning",
        tooltip,
        announce: true,
      };
    }

    return {
      label: t("systemUnavailable"),
      tone: "danger",
      tooltip,
      announce: true,
    };
  })();

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={summary.label}
            aria-live={summary.announce ? "polite" : "off"}
            className="inline-flex size-8 items-center justify-center gap-2 rounded-md text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:w-auto sm:px-2.5"
          />
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-full",
            DOT_CLASS_BY_TONE[summary.tone],
          )}
        />
        <span className="hidden whitespace-nowrap sm:inline">
          {summary.label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end">
        <p className="font-medium sm:hidden">{summary.label}</p>
        <p>{summary.tooltip}</p>
      </TooltipContent>
    </Tooltip>
  );
}
