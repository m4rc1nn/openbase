"use client";

import { useState, type ReactNode } from "react";
import { AlertCircle, Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type {
  ErrorOperationKind,
  TechnicalErrorDetails,
} from "@/lib/api/human-errors";
import { useHumanError } from "@/lib/api/use-human-error";
import { cn } from "@/lib/utils";

export interface TechnicalDetailsDisclosureProps {
  readonly details: TechnicalErrorDetails;
  readonly className?: string;
}

export function TechnicalDetailsDisclosure({
  details,
  className,
}: TechnicalDetailsDisclosureProps) {
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const [copied, setCopied] = useState(false);

  const handleCopyCorrelationId = async () => {
    if (!details.correlationId) {
      return;
    }
    try {
      await navigator.clipboard.writeText(details.correlationId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <details className={cn("pt-1 text-[11px] opacity-85", className)}>
      <summary className="cursor-pointer select-none font-medium hover:opacity-100">
        {tCommon("technicalDetails")}
      </summary>
      <div className="mt-1.5 space-y-1 rounded-md border border-current/15 bg-background/50 p-2 font-mono text-[11px] text-foreground/85 break-all">
        {details.code ? (
          <p>{tErrors("technical.code", { value: details.code })}</p>
        ) : null}
        {details.status !== undefined ? (
          <p>{tErrors("technical.status", { value: details.status })}</p>
        ) : null}
        {details.type ? (
          <p>{tErrors("technical.type", { value: details.type })}</p>
        ) : null}
        {details.correlationId ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-all">
              {tErrors("technical.correlationId", {
                value: details.correlationId,
              })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 gap-1 px-1.5 font-sans text-[11px]"
              onClick={() => {
                void handleCopyCorrelationId();
              }}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-3" />
              ) : (
                <Copy aria-hidden="true" className="size-3" />
              )}
              <span>
                {copied
                  ? tErrors("technical.copied")
                  : tErrors("technical.copyId")}
              </span>
            </Button>
          </div>
        ) : null}
        {details.rawDetail ? (
          <p className="break-words font-sans text-muted-foreground">
            {tErrors("technical.details", { value: details.rawDetail })}
          </p>
        ) : null}
      </div>
    </details>
  );
}

export interface ProblemAlertProps {
  readonly error: Error;
  readonly title?: string;
  readonly detailOverride?: string;
  readonly hint?: string;
  readonly operationKind?: ErrorOperationKind;
  readonly showIcon?: boolean;
  readonly action?: ReactNode;
  readonly className?: string;
}

export function ProblemAlert({
  error,
  title,
  detailOverride,
  hint,
  operationKind = "write",
  showIcon = false,
  action,
  className,
}: ProblemAlertProps) {
  const { presentError } = useHumanError();
  const presented = presentError(error, { operationKind });
  const heading = title ?? presented.title;
  const message = detailOverride ?? presented.description;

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
          <p className="font-medium break-words">{heading}</p>
          <p className="break-words">{message}</p>
          {presented.fieldErrors.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 pt-0.5 text-destructive/95">
              {presented.fieldErrors.map((fieldError, index) => (
                <li
                  key={`${fieldError.rawField}-${index}`}
                  className="break-words"
                >
                  <span className="font-medium">{fieldError.field}:</span>{" "}
                  <span>{fieldError.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {hint ? (
            <p className="text-muted-foreground break-words">{hint}</p>
          ) : null}
          {presented.technicalDetails ? (
            <TechnicalDetailsDisclosure details={presented.technicalDetails} />
          ) : null}
        </div>
      </div>
      {action ? (
        <div className="mt-2.5 flex flex-wrap gap-2">{action}</div>
      ) : null}
    </div>
  );
}
