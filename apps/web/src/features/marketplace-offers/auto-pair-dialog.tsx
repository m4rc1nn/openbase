"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AutoPairMarketplaceOffersResponse } from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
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
  const hasAnyActionSelected =
    matchBySku || matchByEan || createMissingProducts;

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAnyActionSelected) {
      return;
    }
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
      <DialogContent layout="sticky" className="sm:max-w-lg">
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
          <form
            onSubmit={handleRun}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody className="space-y-3">
              {autoPairMutation.error ? (
                <ProblemAlert
                  error={autoPairMutation.error}
                  title={t("title")}
                />
              ) : null}

              <div className="divide-y divide-border/70 rounded-lg border bg-card">
                <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-sm">
                  <Checkbox
                    checked={matchBySku}
                    onCheckedChange={(c) => setMatchBySku(Boolean(c))}
                  />
                  <span>{t("matchBySku")}</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-sm">
                  <Checkbox
                    checked={matchByEan}
                    onCheckedChange={(c) => setMatchByEan(Boolean(c))}
                  />
                  <span>{t("matchByEan")}</span>
                </label>

                <div className="px-3.5 py-2.5">
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                    <Checkbox
                      checked={createMissingProducts}
                      onCheckedChange={(c) =>
                        setCreateMissingProducts(Boolean(c))
                      }
                    />
                    <span>{t("createMissing")}</span>
                  </label>
                  {createMissingProducts ? (
                    <label className="mt-2 ml-6 flex cursor-pointer items-center gap-2.5 border-l-2 border-primary/30 pl-3 text-xs text-muted-foreground">
                      <Checkbox
                        checked={initializeLocalStock}
                        onCheckedChange={(c) =>
                          setInitializeLocalStock(Boolean(c))
                        }
                      />
                      <span>{t("initializeLocalStock")}</span>
                    </label>
                  ) : null}
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-sm">
                  <Checkbox
                    checked={syncStockEnabled}
                    onCheckedChange={(c) => setSyncStockEnabled(Boolean(c))}
                  />
                  <span>{t("syncStock")}</span>
                </label>
              </div>
            </DialogBody>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={autoPairMutation.isPending || !hasAnyActionSelected}
              >
                {autoPairMutation.isPending ? t("running") : t("run")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                  <div className="text-muted-foreground">SKU</div>
                  <div className="text-lg font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                    {result.pairedBySku}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                  <div className="text-muted-foreground">EAN</div>
                  <div className="text-lg font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                    {result.pairedByEan}
                  </div>
                </div>
                <div className="rounded-lg border border-primary/25 bg-primary/5 p-2.5">
                  <div className="text-muted-foreground">
                    {t("resultCreated")}
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums">
                    {result.createdProducts}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/30 p-2.5">
                  <div className="text-muted-foreground">
                    {t("resultSkipped")}
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums">
                    {result.skippedAlreadyLinked}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/30 p-2.5">
                  <div className="text-muted-foreground">
                    {t("resultUnmatched")}
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums">
                    {result.unmatchedCount}
                  </div>
                </div>
                <div
                  className={
                    result.conflictCount > 0
                      ? "rounded-lg border border-destructive/40 bg-destructive/10 p-2.5"
                      : "rounded-lg border bg-muted/30 p-2.5"
                  }
                >
                  <div className="text-muted-foreground">
                    {t("resultConflicts")}
                  </div>
                  <div
                    className={
                      result.conflictCount > 0
                        ? "text-lg font-semibold text-destructive tabular-nums"
                        : "text-lg font-semibold text-foreground tabular-nums"
                    }
                  >
                    {result.conflictCount}
                  </div>
                </div>
              </div>

              {result.conflicts.length > 0 ? (
                <div className="space-y-1.5 rounded-lg border p-2.5 text-xs">
                  {result.conflicts.map((c) => (
                    <div
                      key={c.offerId}
                      className="border-b pb-1 last:border-b-0 last:pb-0"
                    >
                      <span translate="no" className="font-mono font-semibold">
                        {c.externalOfferId}:
                      </span>{" "}
                      {c.reason}
                    </div>
                  ))}
                </div>
              ) : null}
            </DialogBody>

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
