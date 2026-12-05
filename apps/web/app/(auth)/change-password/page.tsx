import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChangePasswordForm } from "@/features/auth/change-password-form";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return {
    title: t("changePassword.title"),
  };
}

export default async function ChangePasswordPage() {
  const { initialized, user, apiReachable } = await getServerAuthState();

  if (apiReachable && !initialized) {
    redirect("/setup");
  }

  if (!user) {
    redirect("/login");
  }

  return <ChangePasswordForm requiredByPolicy={user.mustChangePassword} />;
}
