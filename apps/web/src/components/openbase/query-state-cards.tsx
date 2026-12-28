"use client";

import type { ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useHumanError } from "@/lib/api/use-human-error";
import { TechnicalDetailsDisclosure } from "./problem-alert";

export interface QueryLoadingCardProps {
  readonly loadingLabel: string;
  readonly rows?: number;
}

export function QueryLoadingCard({
  loadingLabel,
  rows = 4,
}: QueryLoadingCardProps) {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-48 max-w-full" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </CardHeader>
      <CardContent aria-busy="true" className="space-y-3">
        <span className="sr-only">{loadingLabel}</span>
        {Array.from({ length: rows }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </CardContent>
    </Card>
  );
}

export interface QueryNoticeCardProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly correlationId?: string | null;
  readonly children?: ReactNode;
}

export function QueryNoticeCard({
  icon,
  title,
  description,
  correlationId,
  children,
}: QueryNoticeCardProps) {
  const tCommon = useTranslations("common");

  return (
    <Card className="border-amber-500/40 bg-amber-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {icon}
          <span>{title}</span>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {children || correlationId ? (
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          {children}
          {correlationId ? (
            <p className="font-mono break-all">
              {tCommon("correlationId", { id: correlationId })}
            </p>
          ) : null}
        </CardContent>
      ) : null}
    </Card>
  );
}

export interface QueryErrorCardProps {
  readonly title: string;
  readonly error: Error;
  readonly onRetry: () => void;
}

export function QueryErrorCard({ title, error, onRetry }: QueryErrorCardProps) {
  const tCommon = useTranslations("common");
  const { presentError } = useHumanError();
  const presented = presentError(error, { operationKind: "read" });

  return (
    <Card className="border-destructive/40 bg-destructive/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base text-destructive">
          <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 break-words">
            {title || presented.title}
          </span>
        </CardTitle>
        <CardDescription className="break-words">
          {presented.description}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          {presented.fieldErrors.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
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
          {presented.technicalDetails ? (
            <TechnicalDetailsDisclosure
              details={presented.technicalDetails}
              className="pt-0 text-muted-foreground"
            />
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 self-start"
          onClick={onRetry}
        >
          <RefreshCw aria-hidden="true" className="size-3.5" />
          <span>{tCommon("retry")}</span>
        </Button>
      </CardContent>
    </Card>
  );
}
