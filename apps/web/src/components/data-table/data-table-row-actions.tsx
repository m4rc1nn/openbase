"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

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
}

/**
 * Consistent right-edge Operations menu for operational table rows.
 * Renders only visible groups/items, inserts separators automatically,
 * supports semantic Link navigation as well as callback actions, and
 * explains disabled items clearly.
 */
export function DataTableRowActions({
  ariaLabel,
  groups,
}: DataTableRowActionsProps) {
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.hidden),
    }))
    .filter((group) => group.items.length > 0);

  if (visibleGroups.length === 0) {
    return null;
  }

  return (
    <div className="flex justify-end">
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
    </div>
  );
}
