"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, Search, X } from "lucide-react";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "cn";

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(
      () => {
        setDebounced(value);
      },
      value === "" ? 0 : delayMs,
    );
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

export function dedupeById<T extends { readonly id: string }>(
  items: readonly T[],
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
}

export interface EntityPickerDialogShellProps {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly contextStrip?: ReactNode;
  readonly filters?: ReactNode;
  readonly searchValue: string;
  readonly onSearchChange: (value: string) => void;
  readonly searchPlaceholder: string;
  readonly searchAriaLabel?: string;
  readonly clearSearchLabel: string;
  readonly resetScrollKey: string;
  readonly itemCount: number;
  readonly isInitialLoading: boolean;
  readonly isInitialError: boolean;
  readonly initialError?: unknown;
  readonly onRetryInitial: () => void;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isFetchNextPageError: boolean;
  readonly onLoadMore: () => void;
  readonly loadingLabel: string;
  readonly loadingMoreLabel: string;
  readonly loadMoreLabel: string;
  readonly retryLabel: string;
  readonly endOfResultsLabel: string;
  readonly nextPageErrorLabel: string;
  readonly errorTitle: string;
  readonly emptyState: ReactNode;
  readonly children: ReactNode;
  readonly selectionOptionsSlot?: ReactNode;
  readonly footer: ReactNode;
}

export function EntityPickerDialogShell({
  title,
  description,
  contextStrip,
  filters,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  clearSearchLabel,
  resetScrollKey,
  itemCount,
  isInitialLoading,
  isInitialError,
  initialError,
  onRetryInitial,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  onLoadMore,
  loadingLabel,
  loadingMoreLabel,
  loadMoreLabel,
  retryLabel,
  endOfResultsLabel,
  nextPageErrorLabel,
  errorTitle,
  emptyState,
  children,
  selectionOptionsSlot,
  footer,
}: EntityPickerDialogShellProps) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [resetScrollKey]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 space-y-3 border-b px-5 pt-5 pb-3.5 pr-12">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            {title}
          </DialogTitle>
          {description ? (
            <DialogDescription className="line-clamp-2 text-xs">
              {description}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {contextStrip}
      </div>

      <div className="shrink-0 space-y-2.5 border-b bg-muted/20 px-5 py-3">
        {filters}
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchAriaLabel ?? searchPlaceholder}
            className="pr-8 pl-8"
            autoComplete="off"
            spellCheck={false}
          />
          {searchValue.length > 0 ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label={clearSearchLabel}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={listRef}
        data-testid="entity-picker-scroll-list"
        className="min-h-48 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
      >
        {isInitialLoading && itemCount === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 p-8 text-xs text-muted-foreground"
          >
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            <span>{loadingLabel}</span>
          </div>
        ) : isInitialError && itemCount === 0 ? (
          <div className="space-y-3 p-5">
            <ProblemAlert
              error={
                initialError instanceof Error
                  ? initialError
                  : new Error(errorTitle)
              }
              operationKind="read"
              title={errorTitle}
            />
            <div className="flex justify-center">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRetryInitial}
              >
                {retryLabel}
              </Button>
            </div>
          </div>
        ) : itemCount === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            {emptyState}
          </div>
        ) : (
          <>
            <div className="divide-y">{children}</div>
            <div className="border-t px-4 py-3 text-center text-xs text-muted-foreground">
              {isFetchNextPageError ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-destructive">{nextPageErrorLabel}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={onLoadMore}
                  >
                    {retryLabel}
                  </Button>
                </div>
              ) : isFetchingNextPage ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2"
                >
                  <Loader2
                    aria-hidden="true"
                    className="size-3.5 animate-spin"
                  />
                  <span>{loadingMoreLabel}</span>
                </div>
              ) : hasNextPage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onLoadMore}
                >
                  {loadMoreLabel}
                </Button>
              ) : (
                <span>{endOfResultsLabel}</span>
              )}
            </div>
          </>
        )}
      </div>

      {selectionOptionsSlot ? (
        <div className="shrink-0 border-t bg-muted/20 px-5 py-3">
          {selectionOptionsSlot}
        </div>
      ) : null}

      <DialogFooter className="mx-0 mb-0 shrink-0 rounded-b-xl border-t bg-muted/50 px-5 py-3.5">
        {footer}
      </DialogFooter>
    </div>
  );
}

export interface EntityPickerRowProps {
  readonly as?: "label" | "button";
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly onClick?: () => void;
  readonly leadingControl: ReactNode;
  readonly thumbnail?: ReactNode;
  readonly title: string;
  readonly titleTooltip?: string;
  readonly meta?: ReactNode;
  readonly note?: ReactNode;
  readonly noteTooltip?: string;
  readonly trailingPrimary?: ReactNode;
  readonly trailingSecondary?: ReactNode;
  readonly trailingBadge?: ReactNode;
}

export function EntityPickerRow({
  as = "label",
  selected = false,
  disabled = false,
  onClick,
  leadingControl,
  thumbnail,
  title,
  titleTooltip,
  meta,
  note,
  noteTooltip,
  trailingPrimary,
  trailingSecondary,
  trailingBadge,
}: EntityPickerRowProps) {
  const rowClassName = cn(
    "flex w-full min-w-0 items-start gap-3 px-4 py-2.5 text-left transition-colors",
    disabled
      ? "cursor-not-allowed opacity-65"
      : "cursor-pointer hover:bg-muted/60",
    selected && !disabled ? "bg-muted/70" : "",
  );

  const content = (
    <>
      <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
        {leadingControl}
        {thumbnail}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div
          className="truncate text-sm font-medium text-foreground"
          title={titleTooltip ?? title}
        >
          {title}
        </div>
        {meta ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {meta}
          </div>
        ) : null}
        {note ? (
          <div
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            title={noteTooltip}
          >
            {note}
          </div>
        ) : null}
      </div>
      {trailingPrimary || trailingSecondary || trailingBadge ? (
        <div className="flex max-w-[36%] shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
          {trailingPrimary}
          {trailingSecondary}
          {trailingBadge}
        </div>
      ) : null}
    </>
  );

  if (as === "button") {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-pressed={selected}
        className={cn(
          rowClassName,
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        )}
      >
        {content}
      </button>
    );
  }

  return <label className={rowClassName}>{content}</label>;
}
