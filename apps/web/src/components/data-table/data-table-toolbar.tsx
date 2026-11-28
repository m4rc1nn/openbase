"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const DEFAULT_DEBOUNCE_MS = 300;

export interface DataTableToolbarProps {
  readonly searchValue?: string;
  readonly onSearchChange?: (value: string) => void;
  readonly searchPlaceholder?: string;
  readonly searchAriaLabel?: string;
  readonly searchDebounceMs?: number;
  readonly pills?: ReactNode;
  readonly filters?: ReactNode;
  readonly actions?: ReactNode;
  readonly trailingMeta?: ReactNode;
  readonly activeFilterCount?: number;
  readonly onClearFilters?: () => void;
  readonly className?: string;
}

/**
 * Lean composable toolbar for operational tables:
 * optional quick-filter pills row + debounced search + module filter dropdowns
 * + active-filter indicator & clear CTA + right-aligned primary actions.
 */
export function DataTableToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  searchDebounceMs = DEFAULT_DEBOUNCE_MS,
  pills,
  filters,
  actions,
  trailingMeta,
  activeFilterCount = 0,
  onClearFilters,
  className,
}: DataTableToolbarProps) {
  const t = useTranslations("dataTable");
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

  return (
    <div className={cn("space-y-2", className)}>
      {pills || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">{pills}</div>
          {actions ? (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {onSearchChange ? (
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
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
              className={searchDraft.length > 0 ? "pr-8 pl-8" : "pl-8"}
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

        {filters}

        {activeFilterCount > 0 && onClearFilters ? (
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
