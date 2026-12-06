"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AutoPairMarketplaceOffersResponse } from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useAutoPairMarketplaceOffersMutation } from "./use-marketplace-offers-queries";

export interface AutoPairDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly integrationId?: string;
  readonly selectedOfferIds?: readonly string[];
  readonly defaultCreateMissing?: boolean;
  readonly onCompleted?: (result: AutoPairMarketplaceOffersResponse) => void;
}

export function AutoPairDialog({
  open,
  onOpenChange,
  integrationId,
  selectedOfferIds,
  defaultCreateMissing = false,
  onCompleted,
}: AutoPairDialogProps) {
  const t = useTranslations("marketplaceOffers.autoPairDialog");
  const tCommon = useTranslations("common");
  const autoPairMutation = useAutoPairMarketplaceOffersMutation();

  const [matchBySku, setMatchBySku] = useState(true);
  const [matchByEan, setMatchByEan] = useState(true);
  const [createMissingProducts, setCreateMissingProducts] =
    useState(defaultCreateMissing);
  const [initializeLocalStock, setInitializeLocalStock] = useState(true);
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);
  const [result, setResult] =
    useState<AutoPairMarketplaceOffersResponse | null>(null);

  const isScopedToSelection = Boolean(
    selectedOfferIds && selectedOfferIds.length > 0,
  );

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await autoPairMutation.mutateAsync({
      integrationId: isScopedToSelection ? undefined : integrationId,
      offerIds: isScopedToSelection ? [...(selectedOfferIds ?? [])] : undefined,
      matchBySku,
      matchByEan,
      createMissingProducts,
      initializeLocalStock: createMissingProducts
        ? initializeLocalStock
        : undefined,
      syncStockEnabled,
    });
    setResult(res);
    onCompleted?.(res);
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setResult(null);
      autoPairMutation.reset();
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{t("title")}</span>
            <Badge variant="secondary" className="tabular-nums">
              {isScopedToSelection
                ? t("scopeSelected", { count: selectedOfferIds?.length ?? 0 })
                : t("scopeAllUnlinked")}
            </Badge>
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {!result ? (
          <form onSubmit={handleRun} className="space-y-3">
            {autoPairMutation.error ? (
              <ProblemAlert error={autoPairMutation.error} title={t("title")} />
            ) : null}

            <label className="flex items-center gap-2.5 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={matchBySku}
                onCheckedChange={(c) => setMatchBySku(Boolean(c))}
              />
              <span>{t("matchBySku")}</span>
            </label>

            <label className="flex items-center gap-2.5 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={matchByEan}
                onCheckedChange={(c) => setMatchByEan(Boolean(c))}
              />
              <span>{t("matchByEan")}</span>
            </label>

            <label className="flex items-center gap-2.5 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={createMissingProducts}
                onCheckedChange={(c) => setCreateMissingProducts(Boolean(c))}
              />
              <span>{t("createMissing")}</span>
            </label>

            {createMissingProducts ? (
              <label className="flex items-center gap-2.5 rounded-lg border bg-muted/30 p-3 text-sm">
                <Checkbox
                  checked={initializeLocalStock}
                  onCheckedChange={(c) => setInitializeLocalStock(Boolean(c))}
                />
                <span>{t("initializeLocalStock")}</span>
              </label>
            ) : null}

            <label className="flex items-center gap-2.5 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={syncStockEnabled}
                onCheckedChange={(c) => setSyncStockEnabled(Boolean(c))}
              />
              <span>{t("syncStock")}</span>
            </label>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={autoPairMutation.isPending}>
                {autoPairMutation.isPending ? t("running") : t("run")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-xs sm:grid-cols-3">
              <div>
                SKU:{" "}
                <span className="font-semibold tabular-nums">
                  {result.pairedBySku}
                </span>
              </div>
              <div>
                EAN:{" "}
                <span className="font-semibold tabular-nums">
                  {result.pairedByEan}
                </span>
              </div>
              <div>
                {t("resultCreated")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.createdProducts}
                </span>
              </div>
              <div>
                {t("resultSkipped")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.skippedAlreadyLinked}
                </span>
              </div>
              <div>
                {t("resultUnmatched")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.unmatchedCount}
                </span>
              </div>
              <div>
                {t("resultConflicts")}:{" "}
                <span className="font-semibold tabular-nums">
                  {result.conflictCount}
                </span>
              </div>
            </div>

            {result.conflicts.length > 0 ? (
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border p-2 text-xs">
                {result.conflicts.map((c) => (
                  <div
                    key={c.offerId}
                    className="border-b pb-1 last:border-b-0"
                  >
                    <span translate="no" className="font-mono font-semibold">
                      {c.externalOfferId}:
                    </span>{" "}
                    {c.reason}
                  </div>
                ))}
              </div>
            ) : null}

            <DialogFooter>
              <Button type="button" onClick={() => handleClose(false)}>
                {tCommon("close")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
