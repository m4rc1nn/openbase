"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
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
import { completeSetup } from "@/lib/api/auth";

export function SetupForm() {
  const router = useRouter();
  const t = useTranslations("auth");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (password.length < 12) {
      setError(new Error(t("validation.passwordTooShort")));
      return;
    }

    setSubmitting(true);
    try {
      await completeSetup({
        email: email.trim(),
        password,
      });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(t("errors.setupFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardHeader className="space-y-1.5">
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck aria-hidden="true" className="size-5" />
          <span className="text-xs font-semibold uppercase tracking-wide">
            {t("setup.badge")}
          </span>
        </div>
        <CardTitle className="text-xl">{t("setup.title")}</CardTitle>
        <CardDescription>{t("setup.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? <ProblemAlert error={error} showIcon /> : null}

          <div className="space-y-1.5">
            <label
              htmlFor="setup-email"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.email")}
            </label>
            <Input
              id="setup-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              placeholder={t("fields.emailPlaceholder")}
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="setup-password"
              className="text-sm font-medium text-foreground"
            >
              {t("fields.password")}
            </label>
            <div className="relative">
              <Input
                id="setup-password"
                name="password"
                type={showPassword ? "text" : "password"}
                required
                minLength={12}
                maxLength={128}
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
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

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? t("setup.submitting") : t("setup.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
