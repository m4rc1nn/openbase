"use client";

import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { isApiProblemError } from "@/lib/api/errors";
import { cn } from "@/lib/utils";

export interface ProblemAlertProps {
  readonly error: Error;
  readonly title?: string;
  readonly detailOverride?: string;
  readonly hint?: string;
  readonly showIcon?: boolean;
  readonly action?: ReactNode;
  readonly className?: string;
}

export function ProblemAlert({
  error,
  title,
  detailOverride,
  hint,
  showIcon = false,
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
      <div className={showIcon ? "flex items-start gap-2.5" : undefined}>
        {showIcon ? (
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        ) : null}
        <div className="min-w-0 flex-1 space-y-1">
          {title ? <p className="font-medium">{title}</p> : null}
          <p>{message}</p>
          {hint ? <p className="text-muted-foreground">{hint}</p> : null}
          {correlationId ? (
            <details className="pt-1">
              <summary className="cursor-pointer select-none text-[11px] opacity-80 hover:opacity-100">
                {tCommon("technicalDetails")}
              </summary>
              <p className="mt-1 font-mono opacity-80">
                {tCommon("correlationId", { id: correlationId })}
              </p>
            </details>
          ) : null}
        </div>
      </div>
      {action ? <div className="mt-2.5">{action}</div> : null}
    </div>
  );
}
