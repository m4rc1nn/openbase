"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useHoverIntent } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

export type UnderlineTabTone = "default" | "danger" | "warning";

export interface UnderlineTabItem<TId extends string = string> {
  readonly id: TId;
  readonly label: string;
  readonly count?: number;
  readonly badgeLabel?: string;
  readonly active: boolean;
  readonly tone?: UnderlineTabTone;
  readonly icon?: ReactNode;
  readonly onSelect: () => void;
  readonly onPrefetch?: () => void;
}

export interface UnderlineTabBarProps<TId extends string = string> {
  readonly items: readonly UnderlineTabItem<TId>[];
  readonly ariaLabel: string;
  readonly trailing?: ReactNode;
  readonly className?: string;
}

function getTabToneClasses(
  active: boolean,
  tone: UnderlineTabTone,
  hasCountHighlight: boolean,
): string {
  if (active) {
    switch (tone) {
      case "danger":
        return "after:bg-destructive text-destructive font-medium";
      case "warning":
        return "after:bg-amber-500 text-amber-700 font-medium dark:after:bg-amber-400 dark:text-amber-300";
      case "default":
        return "after:bg-primary text-foreground font-medium";
    }
  }

  if (hasCountHighlight) {
    switch (tone) {
      case "danger":
        return "after:bg-transparent text-destructive/90 hover:after:bg-destructive/40 hover:text-destructive";
      case "warning":
        return "after:bg-transparent text-amber-700 hover:after:bg-amber-500/40 dark:text-amber-300";
      case "default":
        return "after:bg-transparent text-muted-foreground hover:after:bg-border hover:text-foreground";
    }
  }

  return "after:bg-transparent text-muted-foreground hover:after:bg-border hover:text-foreground";
}

function getCountClasses(
  active: boolean,
  tone: UnderlineTabTone,
  count: number,
): string {
  if (tone === "danger" && count > 0) {
    return "bg-destructive/10 text-destructive";
  }
  if (tone === "warning" && count > 0) {
    return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  }
  if (active) {
    return "bg-primary/10 text-primary";
  }
  return "bg-muted/70 text-muted-foreground";
}

export function getUnderlineTabClassName(
  active: boolean,
  tone: UnderlineTabTone = "default",
  hasCountHighlight = false,
): string {
  return cn(
    "relative inline-flex shrink-0 items-center gap-2 rounded-t-md px-3.5 py-2.5 text-sm whitespace-nowrap transition-colors hover:bg-muted/40 after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
    getTabToneClasses(active, tone, hasCountHighlight),
  );
}

interface UnderlineTabButtonProps<TId extends string = string> {
  readonly item: UnderlineTabItem<TId>;
}

function UnderlineTabButton<TId extends string = string>({
  item,
}: UnderlineTabButtonProps<TId>) {
  const tone = item.tone ?? "default";
  const hasCountHighlight = typeof item.count === "number" && item.count > 0;
  const hoverHandlers = useHoverIntent(
    item.active ? undefined : item.onPrefetch,
  );
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!item.active) {
      return;
    }
    const el = buttonRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({
        inline: "nearest",
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [item.active]);

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={item.active}
      onClick={item.onSelect}
      onMouseEnter={hoverHandlers.onMouseEnter}
      onMouseLeave={hoverHandlers.onMouseLeave}
      onFocus={hoverHandlers.onFocus}
      className={getUnderlineTabClassName(item.active, tone, hasCountHighlight)}
    >
      {item.icon}
      <span>{item.label}</span>
      {typeof item.count === "number" ? (
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs leading-none font-medium tabular-nums",
            getCountClasses(item.active, tone, item.count),
          )}
        >
          {item.count}
        </span>
      ) : null}
      {item.badgeLabel ? (
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs leading-none font-medium text-primary tabular-nums">
          {item.badgeLabel}
        </span>
      ) : null}
    </button>
  );
}

export function UnderlineTabBar<TId extends string = string>({
  items,
  ariaLabel,
  trailing,
  className,
}: UnderlineTabBarProps<TId>) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const updateOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setOverflow({
      left: el.scrollLeft > 4,
      right: maxScroll - el.scrollLeft > 4,
    });
  }, []);

  useEffect(() => {
    updateOverflow();
    const el = scrollerRef.current;
    if (!el) return;
    el.addEventListener("scroll", updateOverflow, { passive: true });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(updateOverflow);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", updateOverflow);
      observer?.disconnect();
    };
  }, [items.length, updateOverflow]);

  return (
    <div className={cn("relative w-full max-w-full", className)}>
      {overflow.left ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-background to-transparent"
        />
      ) : null}
      <div
        ref={scrollerRef}
        role="group"
        aria-label={ariaLabel}
        className="flex w-full max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-border/80 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => (
          <UnderlineTabButton key={item.id} item={item} />
        ))}
        {trailing ? (
          <div className="ml-auto flex shrink-0 items-center pl-2">
            {trailing}
          </div>
        ) : null}
      </div>
      {overflow.right ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-background to-transparent"
        />
      ) : null}
    </div>
  );
}
