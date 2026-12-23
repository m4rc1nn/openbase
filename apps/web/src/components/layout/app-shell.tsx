"use client";

import {
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  ChevronsUpDown,
  Settings,
  ClipboardList,
  KeyRound,
  Layers,
  LayoutDashboard,
  Link2,
  LogOut,
  Moon,
  Package,
  PackageCheck,
  Plug,
  ShoppingCart,
  Sun,
  User as UserIcon,
  Users,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";
import { HealthIndicator } from "@/components/openbase/health-indicator";
import { setLocale } from "@/i18n/actions";
import {
  SUPPORTED_LOCALES,
  isSupportedLocale,
  type AppLocale,
} from "@/i18n/config";
import { logoutAllSessions, logoutSession } from "@/lib/api/auth";
import { prefetchRouteData, useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";
import { useAuth } from "./auth-context";
import {
  filterNavGroupsByScopes,
  resolveActiveNavContext,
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
    case "deliveryOrders":
      return <ClipboardList aria-hidden="true" className="size-4" />;
    case "inventory":
      return <Layers aria-hidden="true" className="size-4" />;
    case "marketplace-offers":
      return <Link2 aria-hidden="true" className="size-4" />;
    case "integrations":
      return <Plug aria-hidden="true" className="size-4" />;
    case "users":
      return <Users aria-hidden="true" className="size-4" />;
  }
}

const emptySubscribe = (): (() => void) => () => {};

function useIsMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

interface SidebarNavMenuItemProps {
  readonly href: string;
  readonly icon: NavIconName;
  readonly label: string;
  readonly isActive: boolean;
  readonly onPrefetch: () => void;
}

function SidebarNavMenuItem({
  href,
  icon,
  label,
  isActive,
  onPrefetch,
}: SidebarNavMenuItemProps) {
  const hoverHandlers = useHoverIntent(isActive ? undefined : onPrefetch);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        tooltip={label}
        render={
          <Link
            href={href}
            aria-current={isActive ? "page" : undefined}
            onMouseEnter={hoverHandlers.onMouseEnter}
            onMouseLeave={hoverHandlers.onMouseLeave}
            onFocus={hoverHandlers.onFocus}
          />
        }
      >
        {renderNavIcon(icon)}
        <span className="group-data-[collapsible=icon]:hidden">{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export interface AppShellProps {
  readonly children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { resolvedTheme, systemTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const locale = useLocale();
  const [isPendingLocale, startLocaleTransition] = useTransition();
  const [signingOut, setSigningOut] = useState(false);
  const [confirmSignOutAllOpen, setConfirmSignOutAllOpen] = useState(false);
  const [signOutAllError, setSignOutAllError] = useState<Error | null>(null);
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);
  const setSidebarCollapsed = useUiStore((state) => state.setSidebarCollapsed);
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");
  const tAuth = useTranslations("auth");
  const tTheme = useTranslations("theme");
  const tLocale = useTranslations("locale");

  const currentLocale: AppLocale = isSupportedLocale(locale) ? locale : "en";
  const currentScheme = mounted && resolvedTheme === "dark" ? "dark" : "light";

  const handleThemeSelect = (target: "light" | "dark") => {
    if (systemTheme && target === systemTheme) {
      setTheme("system");
      return;
    }
    setTheme(target);
  };

  const handleLocaleSelect = (nextLocale: AppLocale) => {
    if (nextLocale === currentLocale) {
      return;
    }
    startLocaleTransition(async () => {
      await setLocale(nextLocale);
      router.refresh();
    });
  };

  const visibleGroups = filterNavGroupsByScopes(user?.scopes);
  const settings = visibleGroups.find((group) => group.key === "settings");
  const activeContext = resolveActiveNavContext(pathname);
  const activeItem = activeContext.item;

  const handleSignOut = async (allDevices: boolean) => {
    setSigningOut(true);
    setSignOutAllError(null);
    try {
      if (allDevices) {
        await logoutAllSessions();
        setConfirmSignOutAllOpen(false);
      } else {
        await logoutSession();
      }
      router.replace("/login");
      router.refresh();
    } catch (err) {
      if (allDevices) {
        setSignOutAllError(
          err instanceof Error
            ? err
            : new Error("Failed to sign out all devices."),
        );
      } else {
        router.replace("/login");
        router.refresh();
      }
    } finally {
      setSigningOut(false);
    }
  };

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
        <SidebarHeader className="flex h-14 flex-row items-center border-b border-sidebar-border px-3 py-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg px-1 py-1 text-sidebar-foreground transition-colors hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:px-0"
          >
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground"
            >
              <Boxes className="size-5" />
            </span>
            <span className="flex flex-col leading-none group-data-[collapsible=icon]:hidden">
              <span className="text-sm font-semibold tracking-tight">
                OpenBase
              </span>
              <span className="text-xs text-sidebar-foreground/70">
                {tCommon("consoleSubtitle")}
              </span>
            </span>
          </Link>
        </SidebarHeader>

        <SidebarContent>
          <nav aria-label={tCommon("primaryNavigation")}>
            {visibleGroups
              .filter((group) => group.key !== "settings")
              .map((group, index) => (
                <SidebarGroup key={group.key}>
                  {index > 0 ? (
                    <div
                      aria-hidden="true"
                      className="mx-auto my-0.5 hidden h-px w-6 bg-sidebar-border group-data-[collapsible=icon]:block"
                    />
                  ) : null}
                  {group.key !== "overview" ? (
                    <SidebarGroupLabel>
                      {tCommon(`navGroups.${group.key}`)}
                    </SidebarGroupLabel>
                  ) : null}
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => {
                        const isActive = activeItem.key === item.key;
                        const label = tNav(`${item.key}.label`);

                        return (
                          <SidebarNavMenuItem
                            key={item.href}
                            href={item.href}
                            icon={item.icon}
                            label={label}
                            isActive={isActive}
                            onPrefetch={() => {
                              router.prefetch(item.href);
                              prefetchRouteData(queryClient, item.href);
                            }}
                          />
                        );
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
          </nav>
        </SidebarContent>

        <SidebarFooter className="border-t border-sidebar-border p-2 group-data-[collapsible=icon]:px-0">
          {settings && (
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <SidebarMenuButton
                        isActive={activeContext.groupKey === "settings"}
                        tooltip={tCommon("navGroups.settings")}
                        aria-label={tCommon("navGroups.settings")}
                      />
                    }
                  >
                    <Settings aria-hidden="true" />
                    <span className="group-data-[collapsible=icon]:hidden">
                      {tCommon("navGroups.settings")}
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="start"
                    className="w-56"
                  >
                    {settings.items.map((item) => (
                      <DropdownMenuItem
                        key={item.key}
                        render={
                          <Link
                            href={item.href}
                            aria-current={
                              activeItem.key === item.key ? "page" : undefined
                            }
                          />
                        }
                      >
                        {renderNavIcon(item.icon)}
                        {tNav(`${item.key}.label`)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          )}
          {user ? (
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <SidebarMenuButton
                        size="lg"
                        tooltip={user.name ?? user.email}
                        aria-label={tAuth("userMenu.triggerAria")}
                      />
                    }
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground group-data-[collapsible=icon]:size-9"
                    >
                      <UserIcon className="size-4" />
                    </span>
                    <div className="grid flex-1 text-left text-xs leading-tight group-data-[collapsible=icon]:hidden">
                      <span className="truncate font-medium text-sidebar-foreground">
                        {user.name ?? user.email}
                      </span>
                      <span className="truncate text-[11px] text-sidebar-foreground/70">
                        {tAuth(`roles.${user.role}`)}
                      </span>
                    </div>
                    <ChevronsUpDown
                      aria-hidden="true"
                      className="ml-auto size-4 shrink-0 text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden"
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="start"
                    className="w-64"
                  >
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="font-normal">
                        <div className="flex flex-col space-y-0.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {user.name ?? user.email}
                          </span>
                          {user.name ? (
                            <span className="truncate text-xs text-muted-foreground">
                              {user.email}
                            </span>
                          ) : null}
                          <span className="text-xs text-muted-foreground">
                            {tAuth(`roles.${user.role}`)}
                          </span>
                        </div>
                      </DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <div className="space-y-2 px-2 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {tTheme("label")}
                        </span>
                        <div
                          role="group"
                          aria-label={tTheme("toggleLabel")}
                          className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
                        >
                          <button
                            type="button"
                            aria-pressed={currentScheme === "light"}
                            aria-label={tTheme("switchToLight")}
                            onClick={() => handleThemeSelect("light")}
                            className={cn(
                              "inline-flex size-8 items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              currentScheme === "light"
                                ? "bg-background text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            <Sun aria-hidden="true" className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-pressed={currentScheme === "dark"}
                            aria-label={tTheme("switchToDark")}
                            onClick={() => handleThemeSelect("dark")}
                            className={cn(
                              "inline-flex size-8 items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              currentScheme === "dark"
                                ? "bg-background text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            <Moon aria-hidden="true" className="size-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {tLocale("label")}
                        </span>
                        <div
                          role="group"
                          aria-label={tLocale("switchLanguage")}
                          className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
                        >
                          {SUPPORTED_LOCALES.map((loc) => (
                            <button
                              key={loc}
                              type="button"
                              disabled={isPendingLocale}
                              aria-pressed={currentLocale === loc}
                              onClick={() => handleLocaleSelect(loc)}
                              className={cn(
                                "min-h-8 min-w-8 rounded-sm px-2.5 py-1 text-xs font-medium uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                currentLocale === loc
                                  ? "bg-background text-foreground shadow-xs"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {loc}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem render={<Link href="/change-password" />}>
                      <KeyRound aria-hidden="true" className="size-4" />
                      <span>{tAuth("userMenu.changePassword")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={signingOut}
                      onClick={() => {
                        void handleSignOut(false);
                      }}
                    >
                      <LogOut aria-hidden="true" className="size-4" />
                      <span>{tAuth("userMenu.signOut")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={signingOut}
                      variant="destructive"
                      onClick={() => {
                        setSignOutAllError(null);
                        setConfirmSignOutAllOpen(true);
                      }}
                    >
                      <LogOut aria-hidden="true" className="size-4" />
                      <span>{tAuth("userMenu.signOutAll")}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          ) : null}
        </SidebarFooter>

        <SidebarRail />
      </Sidebar>

      <div className="relative flex min-h-svh min-w-0 flex-1 flex-col bg-background">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:gap-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="min-h-8 min-w-8 shrink-0" />
            <Separator orientation="vertical" className="h-4" />
            <nav
              aria-label={tCommon("breadcrumbAria")}
              className="flex min-w-0 items-center gap-1.5 text-sm"
            >
              {activeContext.groupKey !== "overview" &&
              activeItem.key !== "inventory" ? (
                <>
                  <span className="hidden truncate text-muted-foreground sm:inline">
                    {tCommon(`navGroups.${activeContext.groupKey}`)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="hidden text-muted-foreground/60 sm:inline"
                  >
                    /
                  </span>
                </>
              ) : null}
              <span className="truncate font-medium text-foreground">
                {tNav(`${activeItem.key}.label`)}
              </span>
            </nav>
          </div>
          <HealthIndicator />
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="w-full max-w-none flex-1 px-6 py-6 outline-none md:px-9 md:py-8"
        >
          {children}
        </main>
      </div>

      <ConfirmActionDialog
        open={confirmSignOutAllOpen}
        onOpenChange={(open) => {
          setConfirmSignOutAllOpen(open);
          if (!open) {
            setSignOutAllError(null);
          }
        }}
        title={tAuth("userMenu.signOutAllTitle")}
        description={tAuth("userMenu.signOutAllDescription")}
        confirmLabel={tAuth("userMenu.signOutAllConfirm")}
        pendingLabel={tAuth("userMenu.signOutAllPending")}
        errorTitle={tAuth("userMenu.signOutAllErrorTitle")}
        isPending={signingOut}
        error={signOutAllError}
        onConfirm={() => {
          void handleSignOut(true);
        }}
      />
    </SidebarProvider>
  );
}
