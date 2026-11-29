"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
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
import { useExchangeAllegroOAuthMutation } from "@/features/integrations/use-integrations-queries";

function AllegroOAuthCallbackInner() {
  const t = useTranslations("integrations.oauthCallback");
  const router = useRouter();
  const searchParams = useSearchParams();
  const exchangeMutation = useExchangeAllegroOAuthMutation();
  const startedRef = useRef(false);
  const [completedMode, setCompletedMode] = useState<
    "created" | "reconnected" | null
  >(null);

  const code = searchParams.get("code")?.trim() ?? "";
  const state = searchParams.get("state")?.trim() ?? "";
  const oauthError = searchParams.get("error")?.trim() ?? "";
  const oauthErrorDescription =
    searchParams.get("error_description")?.trim() ?? "";

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    if (oauthError || !code || !state) {
      return;
    }
    startedRef.current = true;
    exchangeMutation.mutate(
      { code, state },
      {
        onSuccess: (res) => {
          setCompletedMode(res.mode);
          router.replace(`/integrations?allegro=${res.mode}`);
        },
      },
    );
  }, [code, exchangeMutation, oauthError, router, state]);

  const missingParams = !oauthError && (!code || !state);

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
                  oauthErrorDescription || `Allegro returned: ${oauthError}`,
                )
              }
              title={t("failedTitle")}
            />
          ) : missingParams ? (
            <ProblemAlert
              error={new Error(t("missingParamsError"))}
              title={t("failedTitle")}
            />
          ) : exchangeMutation.error ? (
            <ProblemAlert
              error={exchangeMutation.error}
              title={t("failedTitle")}
            />
          ) : null}

          <div className="flex justify-end gap-2">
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
            {exchangeMutation.error && code && state ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  exchangeMutation.reset();
                  exchangeMutation.mutate(
                    { code, state },
                    {
                      onSuccess: (res) => {
                        setCompletedMode(res.mode);
                        router.replace(`/integrations?allegro=${res.mode}`);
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

export default function AllegroOAuthCallbackPage() {
  return (
    <Suspense>
      <AllegroOAuthCallbackInner />
    </Suspense>
  );
}
