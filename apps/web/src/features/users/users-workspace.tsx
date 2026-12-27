"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateUserResponse, UserSummary } from "@openbase/contracts";
import { KeyRound, Pencil, UserCheck, UserPlus, UserX } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DataTableRowActions } from "@/components/data-table";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { PageHeader } from "@/components/openbase/page-header";
import {
  QueryErrorCard,
  QueryLoadingCard,
} from "@/components/openbase/query-state-cards";
import { StatusBadge } from "@/components/openbase/status-badge";
import { useToast } from "@/components/openbase/toast-provider";
import { useAuth } from "@/components/layout/auth-context";
import { useHumanError } from "@/lib/api/use-human-error";
import { issueUserPasswordReset, listUsers, updateUser } from "@/lib/api/users";
import { formatTimestamp } from "@/lib/formatters";
import { queryKeys } from "@/lib/query-keys";
import { CreateUserDialog } from "./create-user-dialog";
import { EditUserDialog } from "./edit-user-dialog";
import { OneTimeLinkDialog } from "./one-time-link-dialog";

interface PendingLinkState {
  readonly mode: "invite" | "reset";
  readonly email: string;
  readonly token: string;
  readonly expiresAt: string;
}

export function UsersWorkspace() {
  const t = useTranslations("users");
  const tAuth = useTranslations("auth");
  const tTable = useTranslations("dataTable");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { presentError } = useHumanError();
  const { user: currentUser } = useAuth();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserSummary | null>(null);
  const [statusTarget, setStatusTarget] = useState<UserSummary | null>(null);
  const [linkState, setLinkState] = useState<PendingLinkState | null>(null);

  const usersQuery = useQuery({
    queryKey: queryKeys.users.list(),
    queryFn: listUsers,
  });

  const statusMutation = useMutation({
    mutationFn: ({
      target,
      nextStatus,
    }: {
      target: UserSummary;
      nextStatus: "ACTIVE" | "DISABLED";
    }) => updateUser(target.id, { status: nextStatus }),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users.all() });
      toast.success(
        updated.status === "DISABLED"
          ? t("toasts.userDisabledTitle")
          : t("toasts.userEnabledTitle"),
        updated.email,
      );
      setStatusTarget(null);
    },
    onError: (err) => {
      toast.error(
        t("errors.updateFailed"),
        presentError(err, { operationKind: "write" }).description,
      );
    },
  });

  const resetLinkMutation = useMutation({
    mutationFn: (target: UserSummary) =>
      issueUserPasswordReset(target.id).then((res) => ({ target, res })),
    onSuccess: ({ target, res }) => {
      setLinkState({
        mode: "reset",
        email: target.email,
        token: res.resetToken,
        expiresAt: res.expiresAt,
      });
    },
    onError: (err) => {
      toast.error(
        t("errors.resetLinkFailed"),
        presentError(err, { operationKind: "write" }).description,
      );
    },
  });

  const handleCreated = (response: CreateUserResponse) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.users.all() });
    if (response.inviteToken && response.inviteExpiresAt) {
      setLinkState({
        mode: "invite",
        email: response.user.email,
        token: response.inviteToken,
        expiresAt: response.inviteExpiresAt,
      });
    } else {
      toast.success(t("toasts.userCreatedTitle"), response.user.email);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        hideDescriptionOnMobile
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setCreateOpen(true);
            }}
          >
            <UserPlus aria-hidden="true" className="size-4" />
            <span>{t("actions.addUser")}</span>
          </Button>
        }
      />

      {usersQuery.isPending ? (
        <QueryLoadingCard loadingLabel={t("pageTitle")} rows={4} />
      ) : usersQuery.isError ? (
        <QueryErrorCard
          error={usersQuery.error}
          title={t("errors.loadFailed")}
          onRetry={() => {
            void usersQuery.refetch();
          }}
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="h-9">
                  <TableHead>{t("columns.user")}</TableHead>
                  <TableHead>{t("columns.role")}</TableHead>
                  <TableHead>{t("columns.status")}</TableHead>
                  <TableHead>{t("columns.lastLogin")}</TableHead>
                  <TableHead className="w-px whitespace-nowrap text-right">
                    {t("columns.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usersQuery.data.data.map((member) => {
                  const isSelf = currentUser?.id === member.id;
                  const isDisabled = member.status === "DISABLED";

                  return (
                    <TableRow key={member.id}>
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-medium text-foreground">
                            {member.name ?? member.email}
                            {isSelf ? (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                ({t("youBadge")})
                              </span>
                            ) : null}
                          </span>
                          {member.name ? (
                            <span className="text-xs text-muted-foreground">
                              {member.email}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {tAuth(`roles.${member.role}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            label={
                              isDisabled
                                ? t("statuses.disabled")
                                : t("statuses.active")
                            }
                            tone={isDisabled ? "neutral" : "success"}
                          />
                          {!member.hasPassword && !isDisabled ? (
                            <Badge variant="outline">
                              {t("statuses.pendingInvite")}
                            </Badge>
                          ) : null}
                          {member.mustChangePassword && !isDisabled ? (
                            <Badge variant="outline">
                              {t("statuses.mustChangePassword")}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {member.lastLoginAt
                          ? formatTimestamp(member.lastLoginAt, locale)
                          : t("neverLoggedIn")}
                      </TableCell>
                      <TableCell className="w-px whitespace-nowrap text-right">
                        <DataTableRowActions
                          ariaLabel={tTable("rowActionsLabel", {
                            label: member.email,
                          })}
                          primaryAction={{
                            id: "edit",
                            label: t("actions.edit"),
                            icon: (
                              <Pencil aria-hidden="true" className="size-4" />
                            ),
                            onSelect: () => setEditingUser(member),
                          }}
                          secondaryAction={
                            !isDisabled
                              ? {
                                  id: "reset-password",
                                  label: t("actions.resetPassword"),
                                  icon: (
                                    <KeyRound
                                      aria-hidden="true"
                                      className="size-4"
                                    />
                                  ),
                                  disabled: resetLinkMutation.isPending,
                                  onSelect: () =>
                                    resetLinkMutation.mutate(member),
                                }
                              : {
                                  id: "enable",
                                  label: t("actions.enable"),
                                  icon: (
                                    <UserCheck
                                      aria-hidden="true"
                                      className="size-4"
                                    />
                                  ),
                                  onSelect: () => setStatusTarget(member),
                                }
                          }
                          groups={
                            !isDisabled && !isSelf
                              ? [
                                  {
                                    id: "destructive",
                                    items: [
                                      {
                                        id: "disable",
                                        label: t("actions.disable"),
                                        icon: (
                                          <UserX
                                            aria-hidden="true"
                                            className="size-4"
                                          />
                                        ),
                                        variant: "destructive",
                                        onSelect: () => setStatusTarget(member),
                                      },
                                    ],
                                  },
                                ]
                              : []
                          }
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <CreateUserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={handleCreated}
      />

      <EditUserDialog
        user={editingUser}
        onOpenChange={(open) => {
          if (!open) {
            setEditingUser(null);
          }
        }}
        onUpdated={(updated) => {
          void queryClient.invalidateQueries({
            queryKey: queryKeys.users.all(),
          });
          toast.success(t("toasts.userUpdatedTitle"), updated.email);
        }}
      />

      <OneTimeLinkDialog
        open={Boolean(linkState)}
        mode={linkState?.mode ?? "invite"}
        email={linkState?.email ?? ""}
        token={linkState?.token ?? null}
        expiresAt={linkState?.expiresAt ?? null}
        onOpenChange={(open) => {
          if (!open) {
            setLinkState(null);
          }
        }}
      />

      <ConfirmActionDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setStatusTarget(null);
            statusMutation.reset();
          }
        }}
        tone={statusTarget?.status === "DISABLED" ? "default" : "destructive"}
        title={
          statusTarget?.status === "DISABLED"
            ? t("statusDialog.enableTitle")
            : t("statusDialog.disableTitle")
        }
        description={
          statusTarget
            ? statusTarget.status === "DISABLED"
              ? t("statusDialog.enableDescription", {
                  email: statusTarget.email,
                })
              : t("statusDialog.disableDescription", {
                  email: statusTarget.email,
                })
            : ""
        }
        confirmLabel={
          statusTarget?.status === "DISABLED"
            ? t("actions.enable")
            : t("actions.disable")
        }
        pendingLabel={t("editDialog.submitting")}
        errorTitle={t("errors.updateFailed")}
        error={
          statusMutation.error instanceof Error ? statusMutation.error : null
        }
        isPending={statusMutation.isPending}
        onConfirm={() => {
          if (!statusTarget) return;
          statusMutation.mutate({
            target: statusTarget,
            nextStatus:
              statusTarget.status === "DISABLED" ? "ACTIVE" : "DISABLED",
          });
        }}
      />
    </div>
  );
}
