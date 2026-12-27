"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useExchangeProviderOAuthMutation } from "@/features/integrations/use-integrations-queries";
import { isApiProblemError } from "@/lib/api/errors";

function ProviderOAuthCallbackInner() {
  const t = useTranslations("integrations.oauthCallback");
  const router = useRouter();
  const params = useParams<{ provider?: string }>();
  const searchParams = useSearchParams();
  const exchangeMutation = useExchangeProviderOAuthMutation();
  const startedRef = useRef(false);
  const [completedMode, setCompletedMode] = useState<
    "created" | "reconnected" | null
  >(null);

  const provider =
    typeof params.provider === "string"
      ? params.provider.trim().toUpperCase()
      : "";
  const code = searchParams.get("code")?.trim() ?? "";
  const state = searchParams.get("state")?.trim() ?? "";
  const oauthError = searchParams.get("error")?.trim() ?? "";
  const oauthErrorDescription =
    searchParams.get("error_description")?.trim() ?? "";

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    if (!provider || oauthError || !code || !state) {
      return;
    }
    startedRef.current = true;
    const redirectUri = `${window.location.origin}${window.location.pathname}`;
    exchangeMutation.mutate(
      { provider, payload: { code, state, redirectUri } },
      {
        onSuccess: (res) => {
          setCompletedMode(res.mode);
          router.replace(
            `/integrations?connected=${encodeURIComponent(provider)}&mode=${encodeURIComponent(res.mode)}`,
          );
        },
      },
    );
  }, [code, exchangeMutation, oauthError, provider, router, state]);

  const missingParams = !oauthError && (!provider || !code || !state);
  const isSessionExpired =
    isApiProblemError(exchangeMutation.error) &&
    exchangeMutation.error.status === 401;
  const canRetry = Boolean(
    exchangeMutation.error &&
    !isSessionExpired &&
    !(
      isApiProblemError(exchangeMutation.error) &&
      exchangeMutation.error.status >= 400 &&
      exchangeMutation.error.status < 500
    ),
  );

  return (
    <div className="mx-auto max-w-lg py-10">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            {completedMode ? (
              <CheckCircle2
                aria-hidden="true"
                className="size-5 text-emerald-600 dark:text-emerald-400"
              />
            ) : !oauthError && !missingParams && !exchangeMutation.error ? (
              <Loader2
                aria-hidden="true"
                className="size-5 animate-spin text-primary"
              />
            ) : null}
            <span>{t("title")}</span>
          </CardTitle>
          <CardDescription>
            {completedMode ? t("successDescription") : t("description")}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {oauthError ? (
            <ProblemAlert
              error={
                new Error(
                  oauthErrorDescription ||
                    `${provider} returned: ${oauthError}`,
                )
              }
              title={t("failedTitle")}
            />
          ) : missingParams ? (
            <ProblemAlert
              error={new Error(t("missingParamsError"))}
              title={t("failedTitle")}
            />
          ) : isSessionExpired ? (
            <ProblemAlert
              error={new Error(t("sessionExpiredError"))}
              title={t("failedTitle")}
            />
          ) : exchangeMutation.error ? (
            <ProblemAlert
              error={exchangeMutation.error}
              title={t("failedTitle")}
            />
          ) : null}

          <div className="flex justify-end gap-2">
            {isSessionExpired ? (
              <Link
                href="/login?next=/integrations"
                className={buttonVariants({ variant: "default", size: "sm" })}
              >
                {t("signInAgain")}
              </Link>
            ) : (
              <Link
                href="/integrations"
                className={buttonVariants({
                  variant:
                    oauthError || missingParams || exchangeMutation.error
                      ? "default"
                      : "outline",
                  size: "sm",
                })}
              >
                {t("backToIntegrations")}
              </Link>
            )}
            {canRetry && provider && code && state ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  const redirectUri = `${window.location.origin}${window.location.pathname}`;
                  exchangeMutation.reset();
                  exchangeMutation.mutate(
                    { provider, payload: { code, state, redirectUri } },
                    {
                      onSuccess: (res) => {
                        setCompletedMode(res.mode);
                        router.replace(
                          `/integrations?connected=${encodeURIComponent(provider)}&mode=${encodeURIComponent(res.mode)}`,
                        );
                      },
                    },
                  );
                }}
              >
                {t("retry")}
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function ProviderOAuthCallbackPage() {
  return (
    <Suspense>
      <ProviderOAuthCallbackInner />
    </Suspense>
  );
}
