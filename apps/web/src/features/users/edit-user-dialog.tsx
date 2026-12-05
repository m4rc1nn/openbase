"use client";

import { useState, type FormEvent } from "react";
import type { UserRole, UserSummary } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { updateUser } from "@/lib/api/users";

export interface EditUserDialogProps {
  readonly user: UserSummary | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onUpdated: (user: UserSummary) => void;
}

const ROLE_OPTIONS: readonly UserRole[] = [
  "admin",
  "manager",
  "warehouse_picker",
];

function isUserRole(value: string): value is UserRole {
  return (
    value === "admin" || value === "manager" || value === "warehouse_picker"
  );
}

function EditUserForm({
  user,
  onCancel,
  onUpdated,
}: {
  readonly user: UserSummary;
  readonly onCancel: () => void;
  readonly onUpdated: (user: UserSummary) => void;
}) {
  const t = useTranslations("users");
  const tAuth = useTranslations("auth");
  const [name, setName] = useState(user.name ?? "");
  const [role, setRole] = useState<UserRole>(user.role);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const updated = await updateUser(user.id, {
        name: name.trim().length > 0 ? name.trim() : null,
        role,
      });
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof Error ? err : new Error(t("errors.updateFailed")),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error ? <ProblemAlert error={error} showIcon /> : null}

      <div className="space-y-1.5">
        <label
          htmlFor="edit-user-name"
          className="text-sm font-medium text-foreground"
        >
          {t("fields.nameOptional")}
        </label>
        <Input
          id="edit-user-name"
          type="text"
          maxLength={120}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          placeholder={t("fields.namePlaceholder")}
          disabled={submitting}
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="edit-user-role"
          className="text-sm font-medium text-foreground"
        >
          {t("fields.role")}
        </label>
        <select
          id="edit-user-role"
          value={role}
          onChange={(event) => {
            if (isUserRole(event.target.value)) {
              setRole(event.target.value);
            }
          }}
          disabled={submitting}
          className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        >
          {ROLE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {tAuth(`roles.${option}`)}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {t(`roleDescriptions.${role}`)}
        </p>
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={submitting}
        >
          {t("actions.cancel")}
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? t("editDialog.submitting") : t("editDialog.submit")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EditUserDialog({
  user,
  onOpenChange,
  onUpdated,
}: EditUserDialogProps) {
  const t = useTranslations("users");

  return (
    <Dialog open={Boolean(user)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editDialog.title")}</DialogTitle>
          <DialogDescription>
            {user ? t("editDialog.description", { email: user.email }) : ""}
          </DialogDescription>
        </DialogHeader>

        {user ? (
          <EditUserForm
            key={user.id}
            user={user}
            onCancel={() => {
              onOpenChange(false);
            }}
            onUpdated={(updated) => {
              onOpenChange(false);
              onUpdated(updated);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
