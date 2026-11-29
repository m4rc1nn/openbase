"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface RowActionItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly variant?: "default" | "destructive";
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly hidden?: boolean;
  readonly href?: string;
  readonly external?: boolean;
  readonly download?: boolean;
  readonly onSelect?: () => void;
}

export interface RowActionGroup {
  readonly id: string;
  readonly label?: string;
  readonly items: readonly RowActionItem[];
}

export interface DataTableRowActionsProps {
  readonly ariaLabel: string;
  readonly groups: readonly RowActionGroup[];
  readonly primaryAction?: RowActionItem;
  readonly secondaryAction?: RowActionItem;
}

function renderInlineAction(action: RowActionItem) {
  if (action.hidden) {
    return null;
  }

  const tooltipText = action.disabled
    ? (action.disabledReason ?? action.label)
    : action.label;

  let trigger: ReactNode;

  const inlineActionClassName = cn(
    buttonVariants({ variant: "outline", size: "icon-xs" }),
    "size-7 shrink-0",
  );

  if (action.href && !action.disabled) {
    if (action.external || action.download) {
      trigger = (
        <a
          href={action.href}
          target={action.external ? "_blank" : undefined}
          rel={action.external ? "noopener noreferrer" : undefined}
          download={action.download || undefined}
          title={tooltipText}
          aria-label={action.label}
          className={inlineActionClassName}
        >
          {action.icon}
          <span className="sr-only">{action.label}</span>
        </a>
      );
    } else {
      trigger = (
        <Link
          href={action.href}
          title={tooltipText}
          aria-label={action.label}
          className={inlineActionClassName}
        >
          {action.icon}
          <span className="sr-only">{action.label}</span>
        </Link>
      );
    }
  } else {
    trigger = (
      <Button
        type="button"
        variant="outline"
        size="icon-xs"
        className="size-7 shrink-0"
        disabled={action.disabled}
        title={tooltipText}
        aria-label={action.label}
        onClick={action.onSelect}
      >
        {action.icon}
        <span className="sr-only">{action.label}</span>
      </Button>
    );
  }

  return (
    <Tooltip key={action.id}>
      <TooltipTrigger render={trigger} />
      <TooltipContent>{tooltipText}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Consistent right-edge Operations cell for operational table rows.
 * Optionally renders 1-2 compact inline primary/secondary buttons alongside
 * the overflow `...` menu.
 */
export function DataTableRowActions({
  ariaLabel,
  groups,
  primaryAction,
  secondaryAction,
}: DataTableRowActionsProps) {
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.hidden),
    }))
    .filter((group) => group.items.length > 0);

  if (
    visibleGroups.length === 0 &&
    (!primaryAction || primaryAction.hidden) &&
    (!secondaryAction || secondaryAction.hidden)
  ) {
    return null;
  }

  return (
    <div className="flex w-[108px] shrink-0 items-center justify-end gap-1">
      {primaryAction ? renderInlineAction(primaryAction) : null}
      {secondaryAction ? renderInlineAction(secondaryAction) : null}
      {visibleGroups.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-8 min-w-8"
                aria-label={ariaLabel}
              />
            }
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {visibleGroups.map((group, groupIndex) => (
              <div key={group.id}>
                {groupIndex > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuGroup>
                  {group.label ? (
                    <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                  ) : null}
                  {group.items.map((item) => {
                    const content = (
                      <>
                        {item.icon}
                        <span className="flex flex-col">
                          <span>{item.label}</span>
                          {item.disabled && item.disabledReason ? (
                            <span className="text-[11px] font-normal text-muted-foreground">
                              {item.disabledReason}
                            </span>
                          ) : null}
                        </span>
                      </>
                    );

                    if (item.href && !item.disabled) {
                      if (item.external || item.download) {
                        return (
                          <DropdownMenuItem
                            key={item.id}
                            variant={item.variant ?? "default"}
                            render={
                              <a
                                href={item.href}
                                target={item.external ? "_blank" : undefined}
                                rel={
                                  item.external
                                    ? "noopener noreferrer"
                                    : undefined
                                }
                                download={item.download || undefined}
                              />
                            }
                          >
                            {content}
                          </DropdownMenuItem>
                        );
                      }

                      return (
                        <DropdownMenuItem
                          key={item.id}
                          variant={item.variant ?? "default"}
                          render={<Link href={item.href} />}
                        >
                          {content}
                        </DropdownMenuItem>
                      );
                    }

                    return (
                      <DropdownMenuItem
                        key={item.id}
                        variant={item.variant ?? "default"}
                        disabled={item.disabled}
                        title={item.disabled ? item.disabledReason : undefined}
                        onClick={item.onSelect}
                      >
                        {content}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
