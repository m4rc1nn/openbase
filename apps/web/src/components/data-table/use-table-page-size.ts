"use client";

import { useCallback, useEffect, useState } from "react";
import {
  MAX_LOAD_ALL_ROWS,
  type TablePageSizeSetting,
} from "./table-page-size";

export interface UseTablePageSizeOptions {
  readonly setting: TablePageSizeSetting;
  readonly filtersKey: string;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly loadedCount: number;
  readonly fetchNextPage: () => Promise<unknown>;
  readonly maxRows?: number;
}

export interface UseTablePageSizeResult {
  readonly isLoadingAll: boolean;
  readonly reachedCap: boolean;
  readonly stopLoadingAll: () => void;
}

/**
 * Coordinates `Show: All` sequential cursor fetching with a safe browser cap
 * (`MAX_LOAD_ALL_ROWS = 2500`) and cooperative user stop.
 */
export function useTablePageSize({
  setting,
  filtersKey,
  hasNextPage,
  isFetchingNextPage,
  loadedCount,
  fetchNextPage,
  maxRows = MAX_LOAD_ALL_ROWS,
}: UseTablePageSizeOptions): UseTablePageSizeResult {
  const [stoppedForKey, setStoppedForKey] = useState<string | null>(null);
  const currentKey = `${setting}:${filtersKey}`;
  const isStopped = stoppedForKey === currentKey;

  const reachedCap = setting === "all" && hasNextPage && loadedCount >= maxRows;

  const shouldFetchMore =
    setting === "all" && !isStopped && hasNextPage && loadedCount < maxRows;

  useEffect(() => {
    if (!shouldFetchMore || isFetchingNextPage) {
      return;
    }
    void fetchNextPage();
  }, [fetchNextPage, isFetchingNextPage, shouldFetchMore]);

  const stopLoadingAll = useCallback(() => {
    setStoppedForKey(currentKey);
  }, [currentKey]);

  return {
    isLoadingAll:
      setting === "all" &&
      !isStopped &&
      (shouldFetchMore || isFetchingNextPage),
    reachedCap,
    stopLoadingAll,
  };
}
