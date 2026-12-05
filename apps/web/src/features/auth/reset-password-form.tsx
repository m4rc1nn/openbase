"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, EyeOff, KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { resetPasswordWithToken } from "@/lib/api/auth";

export interface ResetPasswordFormProps {
  readonly initialToken?: string;
}

export function ResetPasswordForm({
  initialToken = "",
}: ResetPasswordFormProps) {
  const t = useTranslations("auth");
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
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
      await resetPasswordWithToken({
        token: token.trim(),
        newPassword,
      });
      setCompleted(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(t("errors.resetFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  if (completed) {
    return (
      <Card className="w-full max-w-md shadow-sm">
        <CardHeader className="space-y-1.5">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 aria-hidden="true" className="size-5" />
            <span className="text-xs font-semibold uppercase tracking-wide">
              OpenBase
            </span>
          </div>
          <CardTitle className="text-xl">{t("reset.successTitle")}</CardTitle>
          <CardDescription>{t("reset.successDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button className="w-full" render={<Link href="/login" />}>
            {t("reset.goToLogin")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardHeader className="space-y-1.5">
        <div className="flex items-center gap-2 text-primary">
          <KeyRound aria-hidden="true" className="size-5" />
          <span className="text-xs font-semibold uppercase tracking-wide">
            OpenBase
          </span>
        </div>
        <CardTitle className="text-xl">{t("reset.title")}</CardTitle>
        <CardDescription>{t("reset.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? <ProblemAlert error={error} showIcon /> : null}

          {!initialToken ? (
            <div className="space-y-1.5">
              <label
                htmlFor="reset-token"
                className="text-sm font-medium text-foreground"
              >
                {t("reset.tokenLabel")}
              </label>
              <Input
                id="reset-token"
                name="token"
                type="text"
                required
                value={token}
                onChange={(event) => {
                  setToken(event.target.value);
                }}
                placeholder={t("reset.tokenPlaceholder")}
                disabled={submitting}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="reset-new-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.newPassword")}
            </label>
            <div className="relative">
              <Input
                id="reset-new-password"
                name="newPassword"
                type={showPassword ? "text" : "password"}
                required
                minLength={12}
                maxLength={128}
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                }}
                placeholder={t("fields.newPasswordPlaceholder")}
                disabled={submitting}
                className="pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-1 top-1/2 size-7 -translate-y-1/2 p-0"
                onClick={() => {
                  setShowPassword((prev) => !prev);
                }}
                aria-label={
                  showPassword
                    ? t("fields.hidePassword")
                    : t("fields.showPassword")
                }
              >
                {showPassword ? (
                  <EyeOff aria-hidden="true" className="size-4" />
                ) : (
                  <Eye aria-hidden="true" className="size-4" />
                )}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("fields.passwordHint")}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="reset-confirm-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.confirmPassword")}
            </label>
            <Input
              id="reset-confirm-password"
              name="confirmPassword"
              type={showPassword ? "text" : "password"}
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

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? t("reset.submitting") : t("reset.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
