"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const DEFAULT_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface DataTablePaginationProps {
  readonly loadedCount: number;
  readonly totalCount?: number;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onLoadMore: () => void;
  readonly pageSize?: number;
  readonly pageSizeOptions?: readonly number[];
  readonly onPageSizeChange?: (pageSize: number) => void;
}

export function DataTablePagination({
  loadedCount,
  totalCount,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  pageSize,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  onPageSizeChange,
}: DataTablePaginationProps) {
  const t = useTranslations("dataTable");

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-live="polite" className="tabular-nums">
          {totalCount !== undefined
            ? t("showingLoadedOfTotal", {
                loaded: loadedCount,
                total: totalCount,
              })
            : t("showingLoaded", { count: loadedCount })}
        </span>

        {pageSize !== undefined && onPageSizeChange ? (
          <div className="flex items-center gap-1.5">
            <span>{t("rowsPerPage")}</span>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                if (!value) return;
                const parsed = Number.parseInt(value, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onPageSizeChange(parsed);
                }
              }}
            >
              <SelectTrigger
                aria-label={t("rowsPerPage")}
                className="h-7 w-20 text-xs tabular-nums"
              >
                <SelectValue>{String(pageSize)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onLoadMore}
          disabled={isFetchingNextPage}
        >
          {isFetchingNextPage ? (
            <>
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              <span>{t("loadingMore")}</span>
            </>
          ) : (
            <span>{t("loadMore")}</span>
          )}
        </Button>
      ) : (
        <span>{t("endOfResults")}</span>
      )}
    </div>
  );
}
