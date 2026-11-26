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
import { StatusBadge, type StatusTone } from "./status-badge";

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
          <span
            className="inline-flex items-center"
            aria-live={summary.announce ? "polite" : "off"}
          />
        }
      >
        <StatusBadge label={summary.label} tone={summary.tone} />
      </TooltipTrigger>
      <TooltipContent side="bottom">{summary.tooltip}</TooltipContent>
    </Tooltip>
  );
}
