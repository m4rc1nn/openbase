"use client";

import { Loader2, OctagonX } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MAX_LOAD_ALL_ROWS,
  TABLE_PAGE_SIZE_OPTIONS,
  parsePageSizeParam,
  type TablePageSizeSetting,
} from "./table-page-size";

export interface DataTablePageSizeSelectProps {
  readonly value: TablePageSizeSetting;
  readonly onChange: (next: TablePageSizeSetting) => void;
  readonly totalCount?: number;
  readonly loadedCount?: number;
  readonly isLoadingAll?: boolean;
  readonly reachedCap?: boolean;
  readonly onStopLoadingAll?: () => void;
}

export function DataTablePageSizeSelect({
  value,
  onChange,
  totalCount,
  loadedCount = 0,
  isLoadingAll = false,
  reachedCap = false,
  onStopLoadingAll,
}: DataTablePageSizeSelectProps) {
  const t = useTranslations("dataTable");

  const allLabel =
    totalCount !== undefined
      ? t("showAllWithCount", { count: totalCount })
      : t("showAll");

  const selectedLabel = value === "all" ? allLabel : String(value);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("showRows")}
        </span>
        <Select
          value={String(value)}
          onValueChange={(nextValue) => {
            if (!nextValue) return;
            onChange(parsePageSizeParam(nextValue));
          }}
        >
          <SelectTrigger
            aria-label={t("showRows")}
            className="h-9 min-w-24 bg-card text-xs font-medium tabular-nums"
          >
            <SelectValue>{selectedLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end">
            {TABLE_PAGE_SIZE_OPTIONS.map((option) => (
              <SelectItem key={option} value={String(option)}>
                {option}
              </SelectItem>
            ))}
            <SelectItem value="all">{allLabel}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoadingAll ? (
        <div
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-xs text-muted-foreground tabular-nums"
        >
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
          <span>
            {totalCount !== undefined
              ? t("loadingAllProgressOfTotal", {
                  loaded: loadedCount,
                  total: totalCount,
                })
              : t("loadingAllProgress", { loaded: loadedCount })}
          </span>
          {onStopLoadingAll ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onStopLoadingAll}
              className="h-6 px-1.5 text-xs text-foreground"
            >
              <OctagonX aria-hidden="true" className="size-3" />
              <span>{t("stopLoading")}</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {reachedCap ? (
        <span
          role="status"
          className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-900 dark:text-amber-200"
        >
          {t("loadAllCapNotice", { max: MAX_LOAD_ALL_ROWS })}
        </span>
      ) : null}
    </div>
  );
}
