"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedControlOption<TValue extends string> {
  readonly value: TValue;
  readonly label: string;
  readonly icon?: ReactNode;
}

export interface SegmentedControlProps<TValue extends string> {
  readonly options: readonly SegmentedControlOption<TValue>[];
  readonly value: TValue;
  readonly onChange: (next: TValue) => void;
  readonly ariaLabel: string;
  readonly fullWidth?: boolean;
  readonly className?: string;
}

export function SegmentedControl<TValue extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidth = false,
  className,
}: SegmentedControlProps<TValue>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "items-center rounded-lg border border-border bg-muted/40 p-0.5",
        fullWidth
          ? "flex w-full min-h-9"
          : "inline-flex max-w-full min-h-9 shrink-0 overflow-x-auto sm:min-h-8",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-center text-xs leading-tight transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              fullWidth
                ? "min-h-8 flex-1"
                : "min-h-8 whitespace-nowrap sm:min-h-7",
              active
                ? "bg-background font-medium text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
