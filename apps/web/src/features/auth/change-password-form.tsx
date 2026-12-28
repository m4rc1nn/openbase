"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PasswordInput } from "@/components/openbase/password-input";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { changeOwnPassword } from "@/lib/api/auth";

export interface ChangePasswordFormProps {
  readonly requiredByPolicy?: boolean;
}

export function ChangePasswordForm({
  requiredByPolicy = false,
}: ChangePasswordFormProps) {
  const router = useRouter();
  const t = useTranslations("auth");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (newPassword.length < 12) {
      setError(new Error(t("validation.passwordTooShort")));
      return;
    }

    if (newPassword !== confirmPassword) {
      setError(new Error(t("validation.passwordsDoNotMatch")));
      return;
    }

    setSubmitting(true);
    try {
      await changeOwnPassword({ currentPassword, newPassword });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err
          : new Error(t("errors.changePasswordFailed")),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-xl">
          {requiredByPolicy
            ? t("changePassword.requiredTitle")
            : t("changePassword.title")}
        </CardTitle>
        <CardDescription>
          {requiredByPolicy
            ? t("changePassword.requiredSubtitle")
            : t("changePassword.subtitle")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? <ProblemAlert error={error} showIcon /> : null}

          <div className="space-y-1.5">
            <label
              htmlFor="current-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.currentPassword")}
            </label>
            <PasswordInput
              id="current-password"
              name="currentPassword"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
              }}
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.newPassword")}
            </label>
            <PasswordInput
              id="new-password"
              name="newPassword"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value);
              }}
              disabled={submitting}
            />
            <p className="text-xs text-muted-foreground">
              {t("fields.passwordHint")}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="confirm-new-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.confirmPassword")}
            </label>
            <PasswordInput
              id="confirm-new-password"
              name="confirmPassword"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
              }}
              disabled={submitting}
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {!requiredByPolicy ? (
              <Button variant="outline" render={<Link href="/" />}>
                {t("changePassword.cancel")}
              </Button>
            ) : null}
            <Button
              type="submit"
              className={requiredByPolicy ? "w-full" : undefined}
              disabled={submitting}
            >
              {submitting
                ? t("changePassword.submitting")
                : t("changePassword.submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
