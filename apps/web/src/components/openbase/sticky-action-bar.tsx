import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface StickyActionBarProps {
  readonly summary?: ReactNode;
  readonly statusNotice?: ReactNode;
  readonly secondaryActions?: ReactNode;
  readonly primaryActions: ReactNode;
  readonly ariaLabel?: string;
  readonly className?: string;
}

/**
 * Sticky bottom contextual action and summary bar for long-form ERP editors.
 * Keeps live totals, validation alerts, and primary Save/Submit actions
 * accessible without scrolling back to the top of the page.
 */
export function StickyActionBar({
  summary,
  statusNotice,
  secondaryActions,
  primaryActions,
  ariaLabel,
  className,
}: StickyActionBarProps) {
  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className={cn(
        "sticky bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-20 flex flex-col gap-2.5 rounded-xl border bg-card/95 px-3.5 py-2.5 shadow-md backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:bottom-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-4 sm:py-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-1">
        {summary}
        {statusNotice}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {secondaryActions}
        {primaryActions}
      </div>
    </div>
  );
}
