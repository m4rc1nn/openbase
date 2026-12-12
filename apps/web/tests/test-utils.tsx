import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { ToastProvider } from "../src/components/openbase/toast-provider";
import { TooltipProvider } from "../src/components/ui/tooltip";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import type { AppLocale } from "../src/i18n/config";

export function getTestMessages(locale: AppLocale) {
  return locale === "pl" ? plMessages : enMessages;
}

export function createTestWrapper(
  options: {
    readonly locale?: AppLocale;
    readonly queryClient?: QueryClient;
  } = {},
) {
  const locale = options.locale ?? "en";
  const messages = getTestMessages(locale);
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
          <TooltipProvider delay={0}>
            <ToastProvider>{children}</ToastProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </NextIntlClientProvider>
    );
  };
}
