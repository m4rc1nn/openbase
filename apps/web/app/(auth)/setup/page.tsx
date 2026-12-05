import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SetupForm } from "@/features/auth/setup-form";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return {
    title: t("setup.title"),
  };
}

export default async function SetupPage() {
  const { initialized, user, apiReachable } = await getServerAuthState();

  if (apiReachable && initialized) {
    redirect(user ? "/" : "/login");
  }

  return <SetupForm />;
}
