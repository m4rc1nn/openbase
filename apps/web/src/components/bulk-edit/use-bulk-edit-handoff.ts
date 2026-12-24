"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BULK_EDIT_DIRECT_URL_IDS_LIMIT,
  MAX_BULK_EDIT_SELECTION_IDS,
  type BulkEditEntityType,
} from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/openbase/toast-provider";
import { createBulkEditSelection } from "@/lib/api/bulk-edit";
import { isApiProblemError } from "@/lib/api/errors";

export interface UseBulkEditHandoffOptions {
  readonly entityType: BulkEditEntityType;
  readonly targetPath: string;
}

export function useBulkEditHandoff({
  entityType,
  targetPath,
}: UseBulkEditHandoffOptions) {
  const router = useRouter();
  const toast = useToast();
  const t = useTranslations("bulkEdit");
  const [isPreparing, setIsPreparing] = useState(false);

  const openBulkEdit = useCallback(
    async (
      ids: readonly string[],
      extraQuery?: Readonly<Record<string, string>>,
    ) => {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) {
        return;
      }

      const extraSuffix = extraQuery
        ? Object.entries(extraQuery)
            .filter(([, val]) => val.length > 0)
            .map(
              ([key, val]) =>
                `&${encodeURIComponent(key)}=${encodeURIComponent(val)}`,
            )
            .join("")
        : "";

      if (uniqueIds.length <= BULK_EDIT_DIRECT_URL_IDS_LIMIT) {
        router.push(
          `${targetPath}?ids=${encodeURIComponent(uniqueIds.join(","))}${extraSuffix}`,
        );
        return;
      }

      if (uniqueIds.length > MAX_BULK_EDIT_SELECTION_IDS) {
        toast.warning(
          t("selectionLimitTitle"),
          t("selectionLimitDescription", {
            max: MAX_BULK_EDIT_SELECTION_IDS,
          }),
        );
        return;
      }

      setIsPreparing(true);
      try {
        const selection = await createBulkEditSelection({
          entityType,
          entityIds: uniqueIds,
        });
        router.push(
          `${targetPath}?selectionId=${encodeURIComponent(selection.id)}${extraSuffix}`,
        );
      } catch (err) {
        toast.error(
          t("prepareErrorTitle"),
          isApiProblemError(err) ? (err.detail ?? err.title) : String(err),
        );
      } finally {
        setIsPreparing(false);
      }
    },
    [entityType, router, t, targetPath, toast],
  );

  return {
    openBulkEdit,
    isPreparing,
  };
}
