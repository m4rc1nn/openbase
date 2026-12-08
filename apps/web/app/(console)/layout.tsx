import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { AuthProvider } from "@/components/layout/auth-context";
import { getServerAuthState } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const { initialized, user, features, apiReachable } =
    await getServerAuthState();

  if (apiReachable && !initialized) {
    redirect("/setup");
  }

  if (!user) {
    redirect("/login");
  }

  if (user.mustChangePassword) {
    redirect("/change-password");
  }

  return (
    <AuthProvider user={user} features={features}>
      <AppShell>{children}</AppShell>
    </AuthProvider>
  );
}
