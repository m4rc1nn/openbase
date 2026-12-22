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
  const hasSelection = Boolean(selectionId) || ids.length > 0;
  const previewKey = selectionId
    ? `sel:${selectionId}`
    : `ids:${ids.join(",")}`;

  return {
    selectionId,
    ids,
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
