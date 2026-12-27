"use client";

import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useHoverIntent } from "@/lib/prefetch";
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
  readonly ariaLabel?: string;
  readonly showLabel?: boolean;
  readonly icon?: ReactNode;
  readonly variant?: "default" | "destructive";
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly hidden?: boolean;
  readonly href?: string;
  readonly external?: boolean;
  readonly download?: boolean;
  readonly onSelect?: () => void;
  readonly onPrefetch?: () => void;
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

const INLINE_ACTION_CLASS =
  "h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground focus-visible:ring-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground";

const INLINE_LABELED_ACTION_CLASS =
  "h-8 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground sm:px-2.5";

interface InlineLinkActionProps extends ComponentPropsWithoutRef<typeof Link> {
  readonly accessibleLabel: string;
  readonly label?: string;
  readonly showLabel?: boolean;
  readonly icon: ReactNode;
  readonly onPrefetch?: () => void;
}

function InlineLinkAction({
  href,
  accessibleLabel,
  label,
  showLabel,
  className,
  icon,
  onPrefetch,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  ...rest
}: InlineLinkActionProps) {
  const hoverHandlers = useHoverIntent(onPrefetch);
  return (
    <Link
      href={href}
      aria-label={accessibleLabel}
      className={className}
      {...rest}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        hoverHandlers.onMouseEnter();
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        hoverHandlers.onMouseLeave();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        hoverHandlers.onFocus();
      }}
    >
      {icon}
      {showLabel && label ? (
        <span className="hidden sm:inline">{label}</span>
      ) : (
        <span className="sr-only">{accessibleLabel}</span>
      )}
    </Link>
  );
}

function renderInlineAction(action: RowActionItem) {
  if (action.hidden) {
    return null;
  }

  const accessibleLabel = action.ariaLabel ?? action.label;
  const tooltipText = action.disabled
    ? (action.disabledReason ?? action.label)
    : action.label;
  const showLabel = Boolean(action.showLabel);

  let trigger: ReactNode;

  const inlineActionClassName = cn(
    buttonVariants({
      variant: "ghost",
      size: showLabel ? "sm" : "icon",
    }),
    showLabel ? INLINE_LABELED_ACTION_CLASS : INLINE_ACTION_CLASS,
  );

  if (action.href && !action.disabled) {
    if (action.external || action.download) {
      trigger = (
        <a
          href={action.href}
          target={action.external ? "_blank" : undefined}
          rel={action.external ? "noopener noreferrer" : undefined}
          download={action.download || undefined}
          aria-label={accessibleLabel}
          className={inlineActionClassName}
        >
          {action.icon}
          {showLabel ? (
            <span className="hidden sm:inline">{action.label}</span>
          ) : (
            <span className="sr-only">{accessibleLabel}</span>
          )}
        </a>
      );
    } else {
      trigger = (
        <InlineLinkAction
          href={action.href}
          accessibleLabel={accessibleLabel}
          label={action.label}
          showLabel={showLabel}
          className={inlineActionClassName}
          icon={action.icon}
          onPrefetch={action.onPrefetch}
        />
      );
    }
  } else {
    trigger = (
      <Button
        type="button"
        variant="ghost"
        size={showLabel ? "sm" : "icon"}
        className={
          showLabel ? INLINE_LABELED_ACTION_CLASS : INLINE_ACTION_CLASS
        }
        disabled={action.disabled}
        focusableWhenDisabled={Boolean(action.disabled)}
        aria-label={accessibleLabel}
        onClick={() => {
          if (action.disabled) {
            return;
          }
          action.onSelect?.();
        }}
      >
        {action.icon}
        {showLabel ? (
          <span className="hidden sm:inline">{action.label}</span>
        ) : (
          <span className="sr-only">{accessibleLabel}</span>
        )}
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
 * Renders up to 2 compact ghost icon-only primary/secondary buttons with tooltips
 * alongside an optional overflow `...` menu.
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
    <div
      data-row-interactive="true"
      className="flex shrink-0 items-center justify-end gap-1.5"
    >
      {primaryAction ? renderInlineAction(primaryAction) : null}
      {secondaryAction ? renderInlineAction(secondaryAction) : null}
      {visibleGroups.length > 0 ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground focus-visible:ring-1"
                      aria-label={ariaLabel}
                    />
                  }
                >
                  <MoreHorizontal aria-hidden="true" className="size-4" />
                  <span className="sr-only">{ariaLabel}</span>
                </DropdownMenuTrigger>
              }
            />
            <TooltipContent>{ariaLabel}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            align="end"
            className="min-w-48"
            finalFocus={() =>
              !document.querySelector('[role="alertdialog"], [role="dialog"]')
            }
          >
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

                    const menuItem = (
                      <DropdownMenuItem
                        key={item.id}
                        variant={item.variant ?? "default"}
                        disabled={item.disabled}
                        className={
                          item.disabled && item.disabledReason
                            ? "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed"
                            : undefined
                        }
                        onClick={() => {
                          if (item.disabled) {
                            return;
                          }
                          item.onSelect?.();
                        }}
                      >
                        {content}
                      </DropdownMenuItem>
                    );

                    if (item.disabled && item.disabledReason) {
                      return (
                        <Tooltip key={item.id}>
                          <TooltipTrigger render={menuItem} />
                          <TooltipContent side="left">
                            {item.disabledReason}
                          </TooltipContent>
                        </Tooltip>
                      );
                    }

                    return menuItem;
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
