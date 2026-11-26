import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  readonly headingLevel?: "h2" | "h3";
  readonly className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  headingLevel = "h2",
  className,
}: EmptyStateProps) {
  const Heading = headingLevel;

  return (
    <Card className={cn("border-dashed", className)}>
      <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
        {icon ? (
          <div
            aria-hidden="true"
            className="flex size-11 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground"
          >
            {icon}
          </div>
        ) : null}
        <div className="max-w-md space-y-1">
          <Heading className="text-base font-semibold tracking-tight text-foreground">
            {title}
          </Heading>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {action ? <div className="pt-2">{action}</div> : null}
      </CardContent>
    </Card>
  );
}
