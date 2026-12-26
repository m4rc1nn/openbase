import { PERMISSIONS } from "@openbase/authorization";
import type { AuthenticatedUser, FeatureFlags } from "@openbase/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { AuthProvider } from "../src/components/layout/auth-context";
import { ToastProvider } from "../src/components/openbase/toast-provider";
import { TooltipProvider } from "../src/components/ui/tooltip";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import type { AppLocale } from "../src/i18n/config";

export const DEFAULT_TEST_USER: AuthenticatedUser = {
  id: "00000000-0000-7000-8000-000000000001",
  accountId: "00000000-0000-7000-8000-000000000010",
  email: "admin@openbase.test",
  name: "Test Admin",
  role: "admin",
  status: "ACTIVE",
  scopes: [...PERMISSIONS],
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

export function getTestMessages(locale: AppLocale) {
  return locale === "pl" ? plMessages : enMessages;
}

export function createTestWrapper(
  options: {
    readonly locale?: AppLocale;
    readonly queryClient?: QueryClient;
    readonly user?: AuthenticatedUser | null;
    readonly features?: FeatureFlags;
  } = {},
) {
  const locale = options.locale ?? "en";
  const messages = getTestMessages(locale);
  const user = options.user === undefined ? DEFAULT_TEST_USER : options.user;
  const queryClient =
    options.queryClient ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

  return function TestWrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={messages}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider user={user} features={options.features}>
            <TooltipProvider delay={0}>
              <ToastProvider>{children}</ToastProvider>
            </TooltipProvider>
          </AuthProvider>
        </QueryClientProvider>
      </NextIntlClientProvider>
    );
  };
}
