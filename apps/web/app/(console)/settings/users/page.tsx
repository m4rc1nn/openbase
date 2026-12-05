import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { UsersWorkspace } from "@/features/users/users-workspace";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("users");
  return {
    title: t("pageTitle"),
  };
}

export default async function UsersSettingsPage() {
  const { user } = await getServerAuthState();
  if (!user || !user.scopes.includes("users:read")) {
    redirect("/");
  }

  return <UsersWorkspace />;
}
