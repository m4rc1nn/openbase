import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LoginForm } from "@/features/auth/login-form";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return {
    title: t("login.title"),
  };
}

interface LoginPageProps {
  readonly searchParams: Promise<{ next?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const [{ initialized, user, apiReachable }, resolvedParams] =
    await Promise.all([getServerAuthState(), searchParams]);

  if (apiReachable && !initialized) {
    redirect("/setup");
  }

  if (user) {
    redirect(user.mustChangePassword ? "/change-password" : "/");
  }

  const nextParam =
    typeof resolvedParams.next === "string" ? resolvedParams.next : undefined;

  return <LoginForm nextPath={nextParam} />;
}
