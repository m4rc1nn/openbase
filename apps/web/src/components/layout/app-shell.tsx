"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Boxes,
  KeyRound,
  LayoutDashboard,
  Link2,
  Package,
  PackageCheck,
  Plug,
  ShoppingCart,
  Warehouse,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { HealthIndicator } from "@/components/openbase/health-indicator";
import { LocaleSwitcher } from "@/components/openbase/locale-switcher";
import { ThemeToggle } from "@/components/openbase/theme-toggle";
import { useUiStore } from "@/stores/ui-store";
import {
  NAV_GROUPS,
  resolveActiveNavItem,
  type NavIconName,
} from "./navigation";

function renderNavIcon(icon: NavIconName): ReactNode {
  switch (icon) {
    case "overview":
      return <LayoutDashboard aria-hidden="true" className="size-4" />;
    case "orders":
      return <ShoppingCart aria-hidden="true" className="size-4" />;
    case "packing":
      return <PackageCheck aria-hidden="true" className="size-4" />;
    case "products":
      return <Package aria-hidden="true" className="size-4" />;
    case "marketplace-offers":
      return <Link2 aria-hidden="true" className="size-4" />;
    case "inventory":
      return <Warehouse aria-hidden="true" className="size-4" />;
    case "integrations":
      return <Plug aria-hidden="true" className="size-4" />;
    case "api-keys":
      return <KeyRound aria-hidden="true" className="size-4" />;
  }
}

export interface AppShellProps {
  readonly children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);
  const setSidebarCollapsed = useUiStore((state) => state.setSidebarCollapsed);
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");

  const activeItem = resolveActiveNavItem(pathname);

  return (
    <SidebarProvider
      open={!sidebarCollapsed}
      onOpenChange={(open) => {
        setSidebarCollapsed(!open);
      }}
    >
      <a href="#main-content" className="skip-link">
        {tCommon("skipToMainContent")}
      </a>

      <Sidebar collapsible="icon">
        <SidebarHeader className="border-b border-sidebar-border px-3 py-3">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-md px-1 py-0.5 text-sidebar-foreground transition-colors hover:text-sidebar-accent-foreground"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
            >
              <Boxes className="size-4" />
            </span>
            <span className="flex flex-col leading-none group-data-[collapsible=icon]:hidden">
              <span className="text-sm font-semibold tracking-tight">
                OpenBase
              </span>
              <span className="text-xs text-muted-foreground">
                {tCommon("consoleSubtitle")}
              </span>
            </span>
          </Link>
        </SidebarHeader>

        <SidebarContent>
          <nav aria-label={tCommon("primaryNavigation")}>
            {NAV_GROUPS.map((group) => (
              <SidebarGroup key={group.key}>
                <SidebarGroupLabel>
                  {tCommon(`navGroups.${group.key}`)}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map((item) => {
                      const isActive =
                        item.href === "/"
                          ? pathname === "/"
                          : pathname === item.href ||
                            pathname.startsWith(`${item.href}/`);
                      const label = tNav(`${item.key}.label`);

                      return (
                        <SidebarMenuItem key={item.href}>
                          <SidebarMenuButton
                            isActive={isActive}
                            tooltip={label}
                            render={
                              <Link
                                href={item.href}
                                aria-current={isActive ? "page" : undefined}
                              />
                            }
                          >
                            {renderNavIcon(item.icon)}
                            <span>{label}</span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </nav>
        </SidebarContent>

        <SidebarFooter className="border-t border-sidebar-border px-3 py-2.5 group-data-[collapsible=icon]:hidden">
          <p className="text-xs text-muted-foreground">
            {tCommon("footerTagline")}
          </p>
        </SidebarFooter>

        <SidebarRail />
      </Sidebar>

      <div className="relative flex min-h-svh min-w-0 flex-1 flex-col bg-background">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:gap-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="min-h-8 min-w-8 shrink-0" />
            <Separator orientation="vertical" className="h-5" />
            <span className="truncate text-sm font-medium text-foreground">
              {tNav(`${activeItem.key}.label`)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <HealthIndicator />
            <LocaleSwitcher />
            <ThemeToggle />
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="w-full max-w-none flex-1 px-4 py-4 outline-none md:px-6 md:py-5"
        >
          {children}
        </main>
      </div>
    </SidebarProvider>
  );
}
