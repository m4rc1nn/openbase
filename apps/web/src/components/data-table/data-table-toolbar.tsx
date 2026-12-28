"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const DEFAULT_DEBOUNCE_MS = 300;

export interface FilterChipProps {
  readonly label: string;
  readonly value: string;
  readonly removeAriaLabel: string;
  readonly onRemove: () => void;
}

export function FilterChip({
  label,
  value,
  removeAriaLabel,
  onRemove,
}: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={removeAriaLabel}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-primary/25 bg-primary/8 px-2.5 text-xs text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="text-primary/75">{label}:</span>
      <span className="font-medium">{value}</span>
      <X aria-hidden="true" className="size-3 text-primary/75" />
    </button>
  );
}

export interface FilterOptionButtonProps {
  readonly label: string;
  readonly selected: boolean;
  readonly onClick: () => void;
}

export function FilterOptionButton({
  label,
  selected,
  onClick,
}: FilterOptionButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "border-primary bg-primary/10 font-semibold text-primary"
          : "border-border bg-muted/40 text-foreground/80 hover:bg-muted hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

export interface DataTableToolbarProps {
  readonly searchValue?: string;
  readonly onSearchChange?: (value: string) => void;
  readonly searchPlaceholder?: string;
  readonly searchAriaLabel?: string;
  readonly searchDebounceMs?: number;
  readonly pills?: ReactNode;
  readonly filters?: ReactNode;
  readonly filterPanel?: ReactNode;
  readonly filterPanelActiveCount?: number;
  readonly filterPanelLabel?: string;
  readonly activeFilterChips?: ReactNode;
  readonly defaultFiltersOpen?: boolean;
  readonly actions?: ReactNode;
  readonly trailingMeta?: ReactNode;
  readonly activeFilterCount?: number;
  readonly onClearFilters?: () => void;
  readonly className?: string;
}

/**
 * Lean composable toolbar for operational tables:
 * optional quick-filter tabs row + debounced search + floating Filters popover
 * with inline active-filter chips + right-aligned trailing metadata.
 */
export function DataTableToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  searchDebounceMs = DEFAULT_DEBOUNCE_MS,
  pills,
  filters,
  filterPanel,
  filterPanelActiveCount = 0,
  filterPanelLabel,
  activeFilterChips,
  defaultFiltersOpen = false,
  actions,
  trailingMeta,
  activeFilterCount = 0,
  onClearFilters,
  className,
}: DataTableToolbarProps) {
  const t = useTranslations("dataTable");
  const [filtersOpen, setFiltersOpen] = useState(defaultFiltersOpen);
  const urlSearch = searchValue ?? "";
  const [draftState, setDraftState] = useState<{
    readonly urlSearch: string;
    readonly value: string;
  }>({ urlSearch, value: urlSearch });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchDraft =
    draftState.urlSearch === urlSearch ? draftState.value : urlSearch;

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const handleSearchInput = (nextValue: string) => {
    setDraftState({ urlSearch, value: nextValue });
    if (!onSearchChange) {
      return;
    }
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      onSearchChange(nextValue.trim());
    }, searchDebounceMs);
  };

  const handleClearSearch = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    setDraftState({ urlSearch, value: "" });
    onSearchChange?.("");
  };

  const resolvedFilterLabel = filterPanelLabel ?? t("filters");

  return (
    <div className={cn("space-y-3", className)}>
      {pills || actions ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 w-full sm:w-auto sm:flex-1">{pills}</div>
          {actions ? (
            <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {onSearchChange || filterPanel ? (
          <div className="flex min-w-0 w-full flex-nowrap items-center gap-2 sm:w-auto sm:flex-1">
            {onSearchChange ? (
              <div className="relative min-w-0 flex-1 sm:min-w-56 sm:max-w-sm">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  name="search"
                  value={searchDraft}
                  onChange={(event) => handleSearchInput(event.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchAriaLabel ?? searchPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className={cn(
                    "h-9 bg-card",
                    searchDraft.length > 0 ? "pr-8 pl-8" : "pl-8",
                  )}
                />
                {searchDraft.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("clearSearch")}
                    onClick={handleClearSearch}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            ) : null}

            {filterPanel ? (
              <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={cn(
                        "h-9 shrink-0 gap-1.5 bg-card px-2.5 text-sm font-medium sm:gap-2 sm:px-3.5",
                        (filtersOpen || filterPanelActiveCount > 0) &&
                          "border-primary/50 bg-primary/8 text-primary hover:bg-primary/12",
                      )}
                    />
                  }
                >
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                  <span>{resolvedFilterLabel}</span>
                  {filterPanelActiveCount > 0 ? (
                    <Badge
                      variant="default"
                      className="h-5 min-w-5 rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular-nums"
                    >
                      {filterPanelActiveCount}
                    </Badge>
                  ) : null}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "size-3.5 transition-transform duration-150",
                      filtersOpen && "rotate-180",
                    )}
                  />
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  sideOffset={8}
                  className="flex max-h-[min(80dvh,var(--available-height))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden p-0"
                >
                  <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
                    <span className="text-sm font-semibold text-foreground">
                      {resolvedFilterLabel}
                    </span>
                    {filterPanelActiveCount > 0 && onClearFilters ? (
                      <button
                        type="button"
                        onClick={onClearFilters}
                        className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {t("resetAll")}
                      </button>
                    ) : null}
                  </div>

                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                    {filterPanel}
                  </div>

                  <div className="flex shrink-0 items-center justify-between border-t bg-muted/30 px-4 py-2.5">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {filterPanelActiveCount > 0
                        ? t("activeFiltersCount", {
                            count: filterPanelActiveCount,
                          })
                        : t("noActiveFilters")}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      onClick={() => setFiltersOpen(false)}
                    >
                      {t("filtersDone")}
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}
          </div>
        ) : null}

        {filters}

        {activeFilterChips}

        {!filterPanel && activeFilterCount > 0 && onClearFilters ? (
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="tabular-nums">
              {t("activeFiltersCount", { count: activeFilterCount })}
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClearFilters}
            >
              <X aria-hidden="true" className="size-3.5" />
              <span>{t("clearFilters")}</span>
            </Button>
          </div>
        ) : null}

        {trailingMeta ? (
          <div className="ml-auto flex items-center gap-2">{trailingMeta}</div>
        ) : null}
      </div>
    </div>
  );
}
