"use client";

import { IntegrationStatus, type Integration } from "@openbase/contracts";
import {
  AlertCircle,
  Pencil,
  Plug,
  PowerOff,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import {
  mapIntegrationStatusTone,
  StatusBadge,
} from "@/components/openbase/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/features/orders/formatters";
import { isApiProblemError } from "@/lib/api/errors";
import { isIntegrationsPermissionDenied } from "./integrations-state";

export interface IntegrationsListProps {
  readonly integrations: readonly Integration[];
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly error: Error | null;
  readonly onRetry: () => void;
  readonly onCreateClick: () => void;
  readonly onEdit: (integration: Integration) => void;
  readonly onDeactivate: (integration: Integration) => void;
}

export function IntegrationsList({
  integrations,
  isPending,
  isFetching,
  error,
  onRetry,
  onCreateClick,
  onEdit,
  onDeactivate,
}: IntegrationsListProps) {
  const locale = useLocale();
  const t = useTranslations("integrations");
  const tCommon = useTranslations("common");

  if (isPending) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent aria-busy="true" className="space-y-3">
          <span className="sr-only">{t("list.loadingLabel")}</span>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-lg" />
          ))}
        </CardContent>
      </Card>
    );
  }

  if (error && isIntegrationsPermissionDenied(error)) {
    return (
      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span>{t("list.permissionDeniedTitle")}</span>
          </CardTitle>
          <CardDescription>
            {t("list.permissionDeniedDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          {isApiProblemError(error) && error.detail ? (
            <p>{error.detail}</p>
          ) : null}
          {isApiProblemError(error) && error.correlationId ? (
            <p className="font-mono">
              {tCommon("correlationId", { id: error.correlationId })}
            </p>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            <span>{t("list.errorTitle")}</span>
          </CardTitle>
          <CardDescription>
            {isApiProblemError(error)
              ? (error.detail ?? error.title)
              : error.message}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-4">
          {isApiProblemError(error) && error.correlationId ? (
            <span className="font-mono text-xs text-muted-foreground">
              {tCommon("correlationId", { id: error.correlationId })}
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

  if (integrations.length === 0) {
    return (
      <EmptyState
        icon={<Plug className="size-5" />}
        title={t("list.emptyTitle")}
        description={t("list.emptyDescription")}
        action={
          <Button type="button" onClick={onCreateClick}>
            {t("actions.addIntegration")}
          </Button>
        }
      />
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="text-base">{t("list.heading")}</CardTitle>
          <CardDescription>
            {t("list.countLabel", { count: integrations.length })}
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          disabled={isFetching}
        >
          <RefreshCw
            aria-hidden="true"
            className={isFetching ? "size-3.5 animate-spin" : "size-3.5"}
          />
          <span>{t("actions.refresh")}</span>
        </Button>
      </CardHeader>

      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("list.columns.name")}</TableHead>
              <TableHead scope="col">{t("list.columns.type")}</TableHead>
              <TableHead scope="col">{t("list.columns.provider")}</TableHead>
              <TableHead scope="col">{t("list.columns.status")}</TableHead>
              <TableHead scope="col">{t("list.columns.lastSync")}</TableHead>
              <TableHead scope="col">{t("list.columns.createdAt")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("list.columns.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {integrations.map((integration) => {
              const isInactive =
                integration.status === IntegrationStatus.INACTIVE;

              return (
                <TableRow key={integration.id}>
                  <TableCell className="font-medium text-foreground">
                    <div>{integration.name}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {t(`types.${integration.type}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {integration.provider}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      label={t(`status.${integration.status}`)}
                      tone={mapIntegrationStatusTone(integration.status)}
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {integration.lastSyncAt
                      ? formatTimestamp(integration.lastSyncAt, locale)
                      : t("list.neverSynced")}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {formatTimestamp(integration.createdAt, locale)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => onEdit(integration)}
                        aria-label={t("actions.editAria", {
                          name: integration.name,
                        })}
                      >
                        <Pencil aria-hidden="true" className="size-3" />
                        <span>{t("actions.edit")}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={isInactive}
                        onClick={() => onDeactivate(integration)}
                        aria-label={t("actions.deactivateAria", {
                          name: integration.name,
                        })}
                      >
                        <PowerOff aria-hidden="true" className="size-3" />
                        <span>{t("actions.deactivate")}</span>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
