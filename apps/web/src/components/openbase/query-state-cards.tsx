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
import { isApiProblemError } from "@/lib/api/errors";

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
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-72" />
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
            <p className="font-mono">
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
  const description = isApiProblemError(error)
    ? (error.detail ?? error.title)
    : error.message;
  const correlationId = isApiProblemError(error) ? error.correlationId : null;

  return (
    <Card className="border-destructive/40 bg-destructive/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base text-destructive">
          <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
          <span>{title}</span>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        {correlationId ? (
          <span className="font-mono text-xs text-muted-foreground">
            {tCommon("correlationId", { id: correlationId })}
          </span>
        ) : (
          <span />
        )}
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" className="size-3.5" />
          <span>{tCommon("retry")}</span>
        </Button>
      </CardContent>
    </Card>
  );
}
