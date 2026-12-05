import type { ReactNode } from "react";
import { Boxes } from "lucide-react";
import { LocaleSwitcher } from "@/components/openbase/locale-switcher";
import { ThemeToggle } from "@/components/openbase/theme-toggle";

export const dynamic = "force-dynamic";

export default function AuthLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <div className="flex min-h-svh flex-col bg-muted/20">
      <header className="flex h-14 items-center justify-between border-b bg-background px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
          >
            <Boxes className="size-4" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-foreground">
            OpenBase
          </span>
        </div>
        <div className="flex items-center gap-2">
          <LocaleSwitcher />
          <ThemeToggle />
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        {children}
      </main>
    </div>
  );
}
