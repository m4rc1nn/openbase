import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ResetPasswordForm } from "@/features/auth/reset-password-form";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return {
    title: t("reset.title"),
  };
}

interface ResetPasswordPageProps {
  readonly searchParams: Promise<{ token?: string | string[] }>;
}

export default async function ResetPasswordPage({
  searchParams,
}: ResetPasswordPageProps) {
  const [{ initialized, apiReachable }, resolvedParams] = await Promise.all([
    getServerAuthState(),
    searchParams,
  ]);

  if (apiReachable && !initialized) {
    redirect("/setup");
  }

  const token =
    typeof resolvedParams.token === "string" ? resolvedParams.token : "";

  return <ResetPasswordForm initialToken={token} />;
}
