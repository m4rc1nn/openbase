"use client";

import { useMemo, type ReactNode } from "react";
import { Toast } from "@base-ui/react/toast";
import {
  AlertCircle,
  CheckCircle2,
  Info,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type ToastVariant = "success" | "error" | "warning" | "info";

interface ToastPayload {
  readonly variant?: ToastVariant;
}

const VARIANT_STYLES: Readonly<Record<ToastVariant, string>> = {
  success:
    "border-emerald-500/35 bg-card text-foreground [&_[data-slot=toast-icon]]:text-emerald-600 dark:[&_[data-slot=toast-icon]]:text-emerald-400",
  error:
    "border-destructive/45 bg-card text-foreground [&_[data-slot=toast-icon]]:text-destructive",
  warning:
    "border-amber-500/40 bg-card text-foreground [&_[data-slot=toast-icon]]:text-amber-600 dark:[&_[data-slot=toast-icon]]:text-amber-400",
  info: "border-border bg-card text-foreground [&_[data-slot=toast-icon]]:text-blue-600 dark:[&_[data-slot=toast-icon]]:text-blue-400",
};

function resolveVariant(type: string | undefined): ToastVariant {
  switch (type) {
    case "success":
    case "error":
    case "warning":
    case "info":
      return type;
    default:
      return "info";
  }
}

function renderVariantIcon(variant: ToastVariant): ReactNode {
  switch (variant) {
    case "success":
      return (
        <CheckCircle2
          data-slot="toast-icon"
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
      );
    case "error":
      return (
        <AlertCircle
          data-slot="toast-icon"
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
      );
    case "warning":
      return (
        <TriangleAlert
          data-slot="toast-icon"
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
      );
    case "info":
      return (
        <Info
          data-slot="toast-icon"
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
      );
  }
}

function ToastList() {
  const { toasts } = Toast.useToastManager<ToastPayload>();
  const tCommon = useTranslations("common");

  return (
    <Toast.Portal>
      <Toast.Viewport
        aria-live="polite"
        className="pointer-events-none fixed top-16 inset-x-3 z-50 flex flex-col gap-2 outline-none sm:inset-x-auto sm:right-4 sm:w-full sm:max-w-sm"
      >
        {toasts.map((toast) => {
          const variant = resolveVariant(toast.type);
          return (
            <Toast.Root
              key={toast.id}
              toast={toast}
              className={cn(
                "pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-3 shadow-lg transition-opacity duration-150",
                "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
                VARIANT_STYLES[variant],
              )}
            >
              {renderVariantIcon(variant)}
              <Toast.Content className="min-w-0 flex-1 space-y-0.5">
                {toast.title ? (
                  <Toast.Title className="text-sm font-medium leading-snug">
                    {toast.title}
                  </Toast.Title>
                ) : null}
                {toast.description ? (
                  <Toast.Description className="text-xs text-muted-foreground">
                    {toast.description}
                  </Toast.Description>
                ) : null}
              </Toast.Content>
              <Toast.Close
                aria-label={tCommon("dismissNotification")}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                <X aria-hidden="true" className="size-3.5" />
              </Toast.Close>
            </Toast.Root>
          );
        })}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

export interface ToastProviderProps {
  readonly children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  return (
    <Toast.Provider timeout={5000} limit={4}>
      {children}
      <ToastList />
    </Toast.Provider>
  );
}

export interface NotifyOptions {
  readonly title: string;
  readonly description?: string;
  readonly timeout?: number;
}

export function useToast() {
  const manager = Toast.useToastManager<ToastPayload>();

  return useMemo(
    () => ({
      success(title: string, description?: string) {
        return manager.add({
          type: "success",
          title,
          description,
          priority: "low",
        });
      },
      error(title: string, description?: string) {
        return manager.add({
          type: "error",
          title,
          description,
          timeout: 7000,
          priority: "high",
        });
      },
      warning(title: string, description?: string) {
        return manager.add({
          type: "warning",
          title,
          description,
          priority: "low",
        });
      },
      info(title: string, description?: string) {
        return manager.add({
          type: "info",
          title,
          description,
          priority: "low",
        });
      },
      notify(variant: ToastVariant, options: NotifyOptions) {
        return manager.add({
          type: variant,
          title: options.title,
          description: options.description,
          timeout: options.timeout,
          priority: variant === "error" ? "high" : "low",
        });
      },
      dismiss(toastId?: string) {
        manager.close(toastId);
      },
    }),
    [manager],
  );
}
