"use client";

import { useQuery } from "@tanstack/react-query";
import { getHealthReady, type HealthReadyResponse } from "@/lib/api/health";
import { queryKeys } from "@/lib/query-keys";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { StatusBadge, type StatusTone } from "./status-badge";

function summarizeHealth(
  data: HealthReadyResponse | undefined,
  isError: boolean,
  isPending: boolean,
): {
  label: string;
  tone: StatusTone;
  tooltip: string;
  announce: boolean;
} {
  if (isPending) {
    return {
      label: "Checking API",
      tone: "neutral",
      tooltip: "Checking OpenBase API readiness...",
      announce: false,
    };
  }

  if (isError || !data) {
    return {
      label: "API Unreachable",
      tone: "danger",
      tooltip: "Cannot reach the OpenBase API via the BFF proxy.",
      announce: true,
    };
  }

  const dbSummary = `PostgreSQL: ${data.checks.database.status}`;
  const temporalSummary = `Temporal: ${data.checks.temporal.status}`;
  const tooltip = `${dbSummary} | ${temporalSummary}`;

  if (data.status === "ready") {
    return {
      label: "System Ready",
      tone: "success",
      tooltip,
      announce: true,
    };
  }

  if (data.status === "degraded") {
    return {
      label: "System Degraded",
      tone: "warning",
      tooltip,
      announce: true,
    };
  }

  return {
    label: "System Unavailable",
    tone: "danger",
    tooltip,
    announce: true,
  };
}

export function HealthIndicator() {
  const { data, isError, isPending } = useQuery({
    queryKey: queryKeys.health.ready(),
    queryFn: ({ signal }) => getHealthReady(signal),
    refetchInterval: 30_000,
    retry: 1,
  });

  const summary = summarizeHealth(data, isError, isPending);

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
