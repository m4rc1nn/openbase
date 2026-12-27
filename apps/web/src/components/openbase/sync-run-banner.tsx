"use client";

import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type SyncRunBannerTone = "running" | "success" | "error";

export interface SyncRunBannerProps {
  readonly tone: SyncRunBannerTone;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
  readonly className?: string;
}

/**
 * Shared compact sync-progress / outcome banner used across Marketplace Offers
 * and Integrations so operators see one consistent status pattern.
 */
export function SyncRunBanner({
  tone,
  title,
  description,
  action,
  onDismiss,
  dismissLabel = "Dismiss",
  className,
}: SyncRunBannerProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs",
        tone === "error"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : tone === "success"
            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
            : "border-primary/30 bg-primary/5 text-foreground",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {tone === "running" ? (
          <Loader2
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 animate-spin text-primary"
          />
        ) : tone === "success" ? (
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
          />
        ) : (
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="min-w-0 space-y-0.5">
          <div className="font-medium">{title}</div>
          {description ? (
            <div className="text-muted-foreground">{description}</div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {action}
        {onDismiss ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={dismissLabel}
            onClick={onDismiss}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
