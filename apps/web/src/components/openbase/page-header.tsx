import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BackLink } from "./back-link";

export interface PageHeaderProps {
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
  readonly backHref?: string;
  readonly backLabel?: string;
  readonly className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel,
  className,
}: PageHeaderProps) {
  const headerRow = (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between",
        !(backHref && backLabel) && className,
      )}
    >
      <div className="min-w-0 space-y-1 sm:flex-1">
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {title}
        </h1>
        {description ? (
          <p className="text-sm text-muted-foreground sm:text-base">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );

  if (backHref && backLabel) {
    return (
      <div className={cn("space-y-2", className)}>
        <div>
          <BackLink href={backHref} label={backLabel} className="-ml-2" />
        </div>
        {headerRow}
      </div>
    );
  }

  return headerRow;
}
