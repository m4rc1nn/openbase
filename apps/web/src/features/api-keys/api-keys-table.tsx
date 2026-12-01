"use client";

import type { ApiKeySummary } from "@openbase/contracts";
import {
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/openbase/empty-state";
import {
  QueryErrorCard,
  QueryLoadingCard,
  QueryNoticeCard,
} from "@/components/openbase/query-state-cards";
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
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isApiProblemError } from "@/lib/api/errors";
import { formatTimestamp } from "@/lib/formatters";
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

  if (isPending) {
    return <QueryLoadingCard loadingLabel={t("table.loadingLabel")} />;
  }

  const errorKind = classifyApiKeysError(error);

  if (error && errorKind === "machine_identity_forbidden") {
    return (
      <QueryNoticeCard
        icon={
          <UserCheck
            aria-hidden="true"
            className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
          />
        }
        title={t("authNotice.title")}
        description={t("authNotice.description")}
        correlationId={isApiProblemError(error) ? error.correlationId : null}
      >
        <p>{t("authNotice.explanation")}</p>
      </QueryNoticeCard>
    );
  }

  if (error && errorKind === "permission_denied") {
    return (
      <QueryNoticeCard
        icon={
          <ShieldAlert
            aria-hidden="true"
            className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
          />
        }
        title={t("table.permissionDeniedTitle")}
        description={t("table.permissionDeniedDescription")}
        correlationId={isApiProblemError(error) ? error.correlationId : null}
      >
        {isApiProblemError(error) && error.detail ? (
          <p>{error.detail}</p>
        ) : null}
      </QueryNoticeCard>
    );
  }

  if (error) {
    return (
      <QueryErrorCard
        title={t("table.errorTitle")}
        error={error}
        onRetry={onRetry}
      />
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
        <Table
          containerProps={{
            tabIndex: 0,
            role: "region",
            "aria-labelledby": "api-keys-table-caption",
            className:
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          }}
        >
          <TableCaption id="api-keys-table-caption" className="sr-only">
            {t("table.heading")}
          </TableCaption>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.name")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.prefix")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.role")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.scopes")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.lastUsed")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.expires")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-xs font-medium text-muted-foreground"
              >
                {t("table.columns.status")}
              </TableHead>
              <TableHead
                scope="col"
                className="h-9 text-right text-xs font-medium text-muted-foreground"
              >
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
                  <TableCell className="max-w-52 font-medium text-foreground">
                    <div className="truncate">{apiKey.name}</div>
                  </TableCell>
                  <TableCell
                    translate="no"
                    className="font-mono text-xs text-foreground"
                  >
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
                          translate="no"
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
                      size="sm"
                      disabled={isRevoked}
                      onClick={() => onRevoke(apiKey)}
                      aria-label={t("actions.revokeAria", {
                        name: apiKey.name,
                      })}
                      className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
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
