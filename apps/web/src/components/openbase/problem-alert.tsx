"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";

export interface ProblemAlertProps {
  readonly error: Error;
  readonly title?: string;
  readonly detailOverride?: string;
  readonly action?: ReactNode;
  readonly className?: string;
}

export function ProblemAlert({
  error,
  title,
  detailOverride,
  action,
  className,
}: ProblemAlertProps) {
  const tCommon = useTranslations("common");
  const message =
    detailOverride ??
    (isApiProblemError(error) ? (error.detail ?? error.title) : error.message);
  const correlationId = isApiProblemError(error) ? error.correlationId : null;

  return (
    <div
      role="alert"
      className={cn(
        "rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive",
        className,
      )}
    >
      {title ? <p className="font-medium">{title}</p> : null}
      <p className={title ? "mt-1" : undefined}>{message}</p>
      {correlationId ? (
        <p className="mt-1 font-mono opacity-80">
          {tCommon("correlationId", { id: correlationId })}
        </p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
