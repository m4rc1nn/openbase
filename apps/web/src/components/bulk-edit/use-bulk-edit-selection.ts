"use client";

import { useEffect, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { parseIdsParam } from "./parse-ids";

export function useBulkEditSelection() {
  const searchParams = useSearchParams();
  const selectionId = searchParams.get("selectionId")?.trim() || null;
  const ids = useMemo(
    () => parseIdsParam(searchParams.get("ids")),
    [searchParams],
  );
  const variantIds = useMemo(
    () => parseIdsParam(searchParams.get("variantIds")),
    [searchParams],
  );
  const hasSelection = Boolean(selectionId) || ids.length > 0;
  const variantSuffix =
    variantIds.length > 0 ? `:vars:${variantIds.join(",")}` : "";
  const previewKey = selectionId
    ? `sel:${selectionId}${variantSuffix}`
    : `ids:${ids.join(",")}${variantSuffix}`;

  return {
    selectionId,
    ids,
    variantIds,
    hasSelection,
    previewKey,
  };
}

export function useUnsavedChangesGuard(hasUnsavedChanges: boolean) {
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);
}
