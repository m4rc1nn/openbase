"use client";

import type { ApiKeySummary } from "@openbase/contracts";
import {
  AlertCircle,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import { StatusBadge } from "@/components/openbase/status-badge";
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
import {
  classifyApiKeysError,
  mapApiKeyStatusTone,
  resolveApiKeyStatus,
} from "./api-keys-state";

export interface ApiKeysTableProps {
  readonly apiKeys: readonly ApiKeySummary[];
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly error: Error | null;
  readonly onRetry: () => void;
  readonly onCreateClick: () => void;
  readonly onRevoke: (apiKey: ApiKeySummary) => void;
}

export function ApiKeysTable({
  apiKeys,
  isPending,
  isFetching,
  error,
  onRetry,
  onCreateClick,
  onRevoke,
}: ApiKeysTableProps) {
  const locale = useLocale();
  const t = useTranslations("apiKeys");
  const tCommon = useTranslations("common");

  if (isPending) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent aria-busy="true" className="space-y-3">
          <span className="sr-only">{t("table.loadingLabel")}</span>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-lg" />
          ))}
        </CardContent>
      </Card>
    );
  }

  const errorKind = classifyApiKeysError(error);

  if (error && errorKind === "machine_identity_forbidden") {
    return (
      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCheck
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span>{t("authNotice.title")}</span>
          </CardTitle>
          <CardDescription>{t("authNotice.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>{t("authNotice.explanation")}</p>
          {isApiProblemError(error) && error.correlationId ? (
            <p className="font-mono">
              {tCommon("correlationId", { id: error.correlationId })}
            </p>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  if (error && errorKind === "permission_denied") {
    return (
      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span>{t("table.permissionDeniedTitle")}</span>
          </CardTitle>
          <CardDescription>
            {t("table.permissionDeniedDescription")}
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
            <span>{t("table.errorTitle")}</span>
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

  if (apiKeys.length === 0) {
    return (
      <EmptyState
        icon={<KeyRound className="size-5" />}
        title={t("table.emptyTitle")}
        description={t("table.emptyDescription")}
        action={
          <Button type="button" onClick={onCreateClick}>
            {t("actions.createKey")}
          </Button>
        }
      />
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="text-base">{t("table.heading")}</CardTitle>
          <CardDescription>
            {t("table.countLabel", { count: apiKeys.length })}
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
              <TableHead scope="col">{t("table.columns.name")}</TableHead>
              <TableHead scope="col">{t("table.columns.prefix")}</TableHead>
              <TableHead scope="col">{t("table.columns.role")}</TableHead>
              <TableHead scope="col">{t("table.columns.scopes")}</TableHead>
              <TableHead scope="col">{t("table.columns.lastUsed")}</TableHead>
              <TableHead scope="col">{t("table.columns.expires")}</TableHead>
              <TableHead scope="col">{t("table.columns.status")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("table.columns.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {apiKeys.map((apiKey) => {
              const status = resolveApiKeyStatus(apiKey);
              const isRevoked = status === "revoked";

              return (
                <TableRow key={apiKey.id}>
                  <TableCell className="font-medium text-foreground">
                    {apiKey.name}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-foreground">
                    {apiKey.keyPrefix}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{t(`roles.${apiKey.role}`)}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex max-w-xs flex-wrap gap-1">
                      {apiKey.scopes.map((scope) => (
                        <Badge
                          key={scope}
                          variant="secondary"
                          className="font-mono text-[11px]"
                        >
                          {scope}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {apiKey.lastUsedAt
                      ? formatTimestamp(apiKey.lastUsedAt, locale)
                      : t("table.neverUsed")}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {apiKey.expiresAt
                      ? formatTimestamp(apiKey.expiresAt, locale)
                      : t("table.neverExpires")}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      label={t(`status.${status}`)}
                      tone={mapApiKeyStatusTone(status)}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={isRevoked}
                      onClick={() => onRevoke(apiKey)}
                      aria-label={t("actions.revokeAria", {
                        name: apiKey.name,
                      })}
                    >
                      <Trash2 aria-hidden="true" className="size-3" />
                      <span>{t("actions.revoke")}</span>
                    </Button>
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
