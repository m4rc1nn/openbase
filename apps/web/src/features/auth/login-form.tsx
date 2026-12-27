"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { PasswordInput } from "@/components/openbase/password-input";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { loginWithPassword } from "@/lib/api/auth";

export interface LoginFormProps {
  readonly nextPath?: string;
}

function resolveSafeNextPath(rawPath: string | undefined): string {
  if (!rawPath) {
    return "/";
  }
  if (
    !rawPath.startsWith("/") ||
    rawPath.startsWith("//") ||
    rawPath.includes("\\") ||
    rawPath.startsWith("/login") ||
    rawPath.startsWith("/setup")
  ) {
    return "/";
  }
  return rawPath;
}

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();
  const t = useTranslations("auth");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const response = await loginWithPassword({
        email: email.trim(),
        password,
      });
      if (response.user.mustChangePassword) {
        router.replace("/change-password");
      } else {
        router.replace(resolveSafeNextPath(nextPath));
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err : new Error(t("errors.loginFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Card className="w-full max-w-md shadow-sm">
        <CardHeader className="space-y-1.5">
          <CardTitle className="text-xl">{t("login.title")}</CardTitle>
          <CardDescription>{t("login.subtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? <ProblemAlert error={error} showIcon /> : null}

            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="text-sm font-medium text-foreground"
              >
                {t("fields.email")}
              </label>
              <Input
                id="login-email"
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="text-sm font-medium text-foreground"
                >
                  {t("fields.password")}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotOpen(true);
                  }}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("login.forgotPassword")}
                </button>
              </div>
              <PasswordInput
                id="login-password"
                name="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                disabled={submitting}
              />
            </div>

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? t("login.submitting") : t("login.submit")}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Dialog open={forgotOpen} onOpenChange={setForgotOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("forgot.title")}</DialogTitle>
            <DialogDescription>{t("forgot.description")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="font-medium text-foreground">
                {t("forgot.teamMemberHeading")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("forgot.teamMemberBody")}
              </p>
            </div>
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="font-medium text-foreground">
                {t("forgot.adminHeading")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("forgot.adminBody")}
              </p>
              <div className="mt-2 flex items-center gap-2 rounded bg-background px-2.5 py-1.5">
                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs text-foreground">
                  pnpm run admin:reset-password
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("forgot.copyCommand")}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText("pnpm run admin:reset-password")
                      .then(() => {
                        setCopiedCmd(true);
                        window.setTimeout(() => setCopiedCmd(false), 2000);
                      });
                  }}
                >
                  {copiedCmd ? (
                    <Check aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5" />
                  )}
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setForgotOpen(false);
              }}
            >
              {t("forgot.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
