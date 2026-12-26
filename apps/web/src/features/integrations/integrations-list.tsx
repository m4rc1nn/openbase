"use client";

import { useState } from "react";
import {
  IntegrationStatus,
  IntegrationType,
  type Integration,
  type ProviderManifest,
} from "@openbase/contracts";
import { isMarketplaceBoundCourierProvider } from "@openbase/integrations-core/eligibility";
import {
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  Plug,
  PowerOff,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { DataTableRowActions } from "@/components/data-table";
import { EmptyState } from "@/components/openbase/empty-state";
import {
  QueryErrorCard,
  QueryLoadingCard,
  QueryNoticeCard,
} from "@/components/openbase/query-state-cards";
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
import { isIntegrationsPermissionDenied } from "./declarative-form-state";

export interface IntegrationsListProps {
  readonly integrations: readonly Integration[];
  readonly providers?: readonly ProviderManifest[];
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly syncingIntegrationId: string | null;
  readonly error: Error | null;
  readonly onRetry: () => void;
  readonly onCreateClick: () => void;
  readonly onSync: (integration: Integration) => void;
  readonly onEdit: (integration: Integration) => void;
  readonly onDeactivate: (integration: Integration) => void;
}

export function IntegrationsList({
  integrations,
  providers = [],
  isPending,
  isFetching,
  syncingIntegrationId,
  error,
  onRetry,
  onCreateClick,
  onSync,
  onEdit,
  onDeactivate,
}: IntegrationsListProps) {
  const providerMap = new Map(
    providers.map((manifest) => [manifest.id.toUpperCase(), manifest]),
  );
  const locale = useLocale();
  const t = useTranslations("integrations");
  const tTable = useTranslations("dataTable");
  const [showInactive, setShowInactive] = useState(false);

  const inactiveCount = integrations.filter(
    (item) => item.status === IntegrationStatus.INACTIVE,
  ).length;
  const integrationById = new Map(integrations.map((item) => [item.id, item]));
  const visibleIntegrations = showInactive
    ? integrations
    : integrations.filter((item) => item.status !== IntegrationStatus.INACTIVE);

  if (isPending) {
    return <QueryLoadingCard loadingLabel={t("list.loadingLabel")} />;
  }

  if (error && isIntegrationsPermissionDenied(error)) {
    return (
      <QueryNoticeCard
        icon={
          <ShieldAlert
            aria-hidden="true"
            className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
          />
        }
        title={t("list.permissionDeniedTitle")}
        description={t("list.permissionDeniedDescription")}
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
        title={t("list.errorTitle")}
        error={error}
        onRetry={onRetry}
      />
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
            {t("list.countLabel", { count: visibleIntegrations.length })}
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {inactiveCount > 0 ? (
            <Button
              type="button"
              variant={showInactive ? "secondary" : "outline"}
              size="sm"
              aria-pressed={showInactive}
              onClick={() => setShowInactive((prev) => !prev)}
            >
              {showInactive ? (
                <EyeOff aria-hidden="true" className="size-3.5" />
              ) : (
                <Eye aria-hidden="true" className="size-3.5" />
              )}
              <span>
                {showInactive
                  ? t("list.hideInactive", { count: inactiveCount })
                  : t("list.showInactive", { count: inactiveCount })}
              </span>
            </Button>
          ) : null}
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
        </div>
      </CardHeader>

      <CardContent>
        {visibleIntegrations.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t("list.allInactiveDescription", { count: inactiveCount })}
          </div>
        ) : (
          <Table
            containerProps={{
              tabIndex: 0,
              role: "region",
              "aria-labelledby": "integrations-table-caption",
              className:
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            }}
          >
            <TableCaption id="integrations-table-caption" className="sr-only">
              {t("list.heading")}
            </TableCaption>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.name")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.type")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.provider")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.status")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.lastSync")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.createdAt")}
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-9 text-right text-xs font-medium text-muted-foreground"
                >
                  {t("list.columns.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleIntegrations.map((integration) => {
                const isInactive =
                  integration.status === IntegrationStatus.INACTIVE;
                const manifest = providerMap.get(
                  integration.provider.toUpperCase(),
                );
                const supportsOAuth = Boolean(
                  manifest?.auth.modes.includes("oauth2"),
                );
                const canSync =
                  (manifest
                    ? manifest.capabilities.supportsOrderSync === true
                    : integration.type === IntegrationType.MARKETPLACE) &&
                  integration.status === IntegrationStatus.ACTIVE;
                const isSyncing = syncingIntegrationId === integration.id;
                const needsReconnect =
                  supportsOAuth &&
                  (integration.status === IntegrationStatus.ERROR ||
                    Boolean(integration.config["authError"]));

                const isBoundCourier =
                  integration.type === IntegrationType.COURIER &&
                  isMarketplaceBoundCourierProvider(integration.provider);
                const parentId = isBoundCourier
                  ? (integration.parentIntegrationId ??
                    (typeof integration.config[
                      "linkedMarketplaceIntegrationId"
                    ] === "string"
                      ? integration.config["linkedMarketplaceIntegrationId"]
                      : null))
                  : null;
                const parentIntegration = parentId
                  ? integrationById.get(parentId)
                  : undefined;

                return (
                  <TableRow key={integration.id}>
                    <TableCell className="max-w-52 font-medium text-foreground">
                      <div className="truncate">{integration.name}</div>
                      {parentIntegration ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <Badge
                            variant="outline"
                            className="text-[11px] font-normal"
                          >
                            {t("list.linkedTo", {
                              name: parentIntegration.name,
                            })}
                          </Badge>
                          {parentIntegration.status !==
                          IntegrationStatus.ACTIVE ? (
                            <Badge
                              variant="destructive"
                              className="text-[11px] font-normal"
                            >
                              {t("list.parentInactive")}
                            </Badge>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {t(`types.${integration.type}`)}
                      </Badge>
                    </TableCell>
                    <TableCell translate="no" className="font-mono text-xs">
                      {manifest?.displayName ?? integration.provider}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge
                          label={t(`status.${integration.status}`)}
                          tone={mapIntegrationStatusTone(integration.status)}
                        />
                        {supportsOAuth ? (
                          integration.status === IntegrationStatus.ERROR ||
                          integration.config["authError"] ? (
                            <Badge
                              variant="destructive"
                              className="text-[11px]"
                            >
                              {t("list.authReconnectRequired")}
                            </Badge>
                          ) : integration.config["hasRefreshToken"] === true ? (
                            <Badge variant="secondary" className="text-[11px]">
                              {t("list.authAutoRefresh")}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[11px]">
                              {t("list.authManual")}
                            </Badge>
                          )
                        ) : null}
                      </div>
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
                      <DataTableRowActions
                        ariaLabel={tTable("rowActionsLabel", {
                          label: integration.name,
                        })}
                        primaryAction={
                          needsReconnect
                            ? {
                                id: "reconnect",
                                label: t("actions.reconnect"),
                                icon: (
                                  <ExternalLink
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                ),
                                onSelect: () => onEdit(integration),
                              }
                            : canSync
                              ? {
                                  id: "sync",
                                  label: isSyncing
                                    ? t("actions.syncing")
                                    : t("actions.sync"),
                                  ariaLabel: t("actions.syncAria", {
                                    name: integration.name,
                                  }),
                                  icon: (
                                    <RefreshCw
                                      aria-hidden="true"
                                      className={
                                        isSyncing
                                          ? "size-4 animate-spin"
                                          : "size-4"
                                      }
                                    />
                                  ),
                                  disabled: isSyncing,
                                  onSelect: () => onSync(integration),
                                }
                              : {
                                  id: "edit",
                                  label: t("actions.edit"),
                                  ariaLabel: t("actions.editAria", {
                                    name: integration.name,
                                  }),
                                  icon: (
                                    <Pencil
                                      aria-hidden="true"
                                      className="size-4"
                                    />
                                  ),
                                  onSelect: () => onEdit(integration),
                                }
                        }
                        secondaryAction={
                          !needsReconnect && canSync
                            ? {
                                id: "edit",
                                label: t("actions.edit"),
                                ariaLabel: t("actions.editAria", {
                                  name: integration.name,
                                }),
                                icon: (
                                  <Pencil
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                ),
                                onSelect: () => onEdit(integration),
                              }
                            : undefined
                        }
                        groups={[
                          ...(needsReconnect && canSync
                            ? [
                                {
                                  id: "sync",
                                  items: [
                                    {
                                      id: "sync",
                                      label: isSyncing
                                        ? t("actions.syncing")
                                        : t("actions.sync"),
                                      ariaLabel: t("actions.syncAria", {
                                        name: integration.name,
                                      }),
                                      icon: (
                                        <RefreshCw
                                          aria-hidden="true"
                                          className={
                                            isSyncing
                                              ? "size-4 animate-spin"
                                              : "size-4"
                                          }
                                        />
                                      ),
                                      disabled: isSyncing,
                                      onSelect: () => onSync(integration),
                                    },
                                  ],
                                },
                              ]
                            : []),
                          {
                            id: "destructive",
                            items: [
                              {
                                id: "deactivate",
                                label: t("actions.deactivate"),
                                ariaLabel: t("actions.deactivateAria", {
                                  name: integration.name,
                                }),
                                icon: (
                                  <PowerOff
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                ),
                                variant: "destructive",
                                hidden: isInactive,
                                onSelect: () => onDeactivate(integration),
                              },
                            ],
                          },
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
