"use client";

import { useState, type FormEvent } from "react";
import type { CreateUserResponse, UserRole } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { PasswordInput } from "@/components/openbase/password-input";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createUser } from "@/lib/api/users";

export interface CreateUserDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (response: CreateUserResponse) => void;
}

const ROLE_OPTIONS: readonly UserRole[] = [
  "manager",
  "warehouse_picker",
  "admin",
];

function isUserRole(value: string): value is UserRole {
  return (
    value === "admin" || value === "manager" || value === "warehouse_picker"
  );
}

export function CreateUserDialog({
  open,
  onOpenChange,
  onCreated,
}: CreateUserDialogProps) {
  const t = useTranslations("users");
  const tAuth = useTranslations("auth");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<UserRole>("manager");
  const [useTempPassword, setUseTempPassword] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const resetForm = () => {
    setEmail("");
    setName("");
    setRole("manager");
    setUseTempPassword(false);
    setTemporaryPassword("");
    setError(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (useTempPassword && temporaryPassword.length < 12) {
      setError(new Error(tAuth("validation.passwordTooShort")));
      return;
    }

    setSubmitting(true);
    try {
      const response = await createUser({
        email: email.trim(),
        name: name.trim().length > 0 ? name.trim() : null,
        role,
        ...(useTempPassword ? { temporaryPassword } : {}),
      });
      resetForm();
      onOpenChange(false);
      onCreated(response);
    } catch (err) {
      setError(
        err instanceof Error ? err : new Error(t("errors.createFailed")),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent layout="sticky" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("createDialog.title")}</DialogTitle>
          <DialogDescription>{t("createDialog.description")}</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <DialogBody className="space-y-4">
            {error ? <ProblemAlert error={error} showIcon /> : null}

            <div className="space-y-1.5">
              <label
                htmlFor="create-user-email"
                className="text-xs font-medium text-foreground"
              >
                {tAuth("fields.email")}
              </label>
              <Input
                id="create-user-email"
                type="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
                placeholder={tAuth("fields.emailPlaceholder")}
                disabled={submitting}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-user-name"
                className="text-xs font-medium text-foreground"
              >
                {t("fields.nameOptional")}
              </label>
              <Input
                id="create-user-name"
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
                htmlFor="create-user-role"
                className="text-xs font-medium text-foreground"
              >
                {t("fields.role")}
              </label>
              <Select
                value={role}
                onValueChange={(nextRole) => {
                  if (nextRole && isUserRole(nextRole)) {
                    setRole(nextRole);
                  }
                }}
                disabled={submitting}
              >
                <SelectTrigger id="create-user-role" className="w-full">
                  <SelectValue>{tAuth(`roles.${role}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {tAuth(`roles.${option}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t(`roleDescriptions.${role}`)}
              </p>
            </div>

            <div className="space-y-2 rounded-md border bg-muted/20 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <Checkbox
                  checked={useTempPassword}
                  onCheckedChange={(checked) => {
                    setUseTempPassword(Boolean(checked));
                  }}
                />
                <span>{t("createDialog.useTemporaryPassword")}</span>
              </label>
              <p className="text-xs text-muted-foreground">
                {useTempPassword
                  ? t("createDialog.tempPasswordHint")
                  : t("createDialog.inviteLinkHint")}
              </p>
              {useTempPassword ? (
                <div className="pt-1">
                  <PasswordInput
                    id="create-user-temp-password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={temporaryPassword}
                    onChange={(event) => {
                      setTemporaryPassword(event.target.value);
                    }}
                    placeholder={tAuth("fields.newPasswordPlaceholder")}
                    disabled={submitting}
                  />
                </div>
              ) : null}
            </div>
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                handleOpenChange(false);
              }}
              disabled={submitting}
            >
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting
                ? t("createDialog.submitting")
                : t("createDialog.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
