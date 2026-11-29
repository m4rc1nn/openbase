"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ImportRunStatus, SkuMappingPolicy } from "@openbase/contracts";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useIntegrationsListQuery } from "@/features/integrations/use-integrations-queries";
import { queryKeys } from "@/lib/query-keys";
import {
  useImportRunQuery,
  useStartImportOffersMutation,
} from "./use-products-queries";

export interface ImportOffersDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function ImportOffersDialog({
  open,
  onOpenChange,
}: ImportOffersDialogProps) {
  const t = useTranslations("products.importDialog");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();

  const integrationsQuery = useIntegrationsListQuery();
  const startMutation = useStartImportOffersMutation();

  const [integrationId, setIntegrationId] = useState("");
  const [importInitialStock, setImportInitialStock] = useState(true);
  const [skuMappingPolicy, setSkuMappingPolicy] = useState<SkuMappingPolicy>(
    SkuMappingPolicy.GENERATE_INTERNAL,
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const activeMarketplaces = (integrationsQuery.data?.data ?? []).filter(
    (i) => i.type === "MARKETPLACE" && i.status === "ACTIVE",
  );

  const selectedIntegrationId =
    integrationId || activeMarketplaces[0]?.id || "";
  const selectedIntegration = activeMarketplaces.find(
    (m) => m.id === selectedIntegrationId,
  );
  const selectedIntegrationLabel = selectedIntegration
    ? `${selectedIntegration.name} (${selectedIntegration.provider})`
    : t("selectPlaceholder");

  const selectedSkuPolicyLabel =
    skuMappingPolicy === SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU
      ? t("skuPolicyExternalId")
      : t("skuPolicyGenerate");
  const runQuery = useImportRunQuery(
    activeRunId ? selectedIntegrationId : null,
    activeRunId,
  );

  const run = runQuery.data;

  useEffect(() => {
    if (
      run &&
      (run.status === ImportRunStatus.COMPLETED ||
        run.status === ImportRunStatus.PARTIALLY_COMPLETED)
    ) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.products.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.inventory.all(),
      });
    }
  }, [run, queryClient]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIntegrationId) return;

    const started = await startMutation.mutateAsync({
      integrationId: selectedIntegrationId,
      payload: {
        importInitialStock,
        skuMappingPolicy,
      },
      idempotencyKey,
    });
    setActiveRunId(started.id);
    setIdempotencyKey(crypto.randomUUID());
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setActiveRunId(null);
      startMutation.reset();
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {!run ? (
          <form onSubmit={handleStart} className="space-y-4">
            {startMutation.error ? (
              <ProblemAlert error={startMutation.error} title={t("title")} />
            ) : null}

            <div className="space-y-1.5">
              <span className="text-sm font-medium">{t("integration")}</span>
              <Select
                value={selectedIntegrationId}
                onValueChange={(val) => {
                  if (val) setIntegrationId(val);
                  setIdempotencyKey(crypto.randomUUID());
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={t("selectPlaceholder")}>
                    {selectedIntegrationLabel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {activeMarketplaces.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} ({m.provider})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <span className="text-sm font-medium">{t("skuPolicy")}</span>
              <Select
                value={skuMappingPolicy}
                onValueChange={(val) => {
                  if (
                    val === SkuMappingPolicy.GENERATE_INTERNAL ||
                    val === SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU
                  ) {
                    setSkuMappingPolicy(val);
                    setIdempotencyKey(crypto.randomUUID());
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{selectedSkuPolicyLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SkuMappingPolicy.GENERATE_INTERNAL}>
                    {t("skuPolicyGenerate")}
                  </SelectItem>
                  <SelectItem value={SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU}>
                    {t("skuPolicyExternalId")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={importInitialStock}
                onCheckedChange={(checked) => {
                  setImportInitialStock(Boolean(checked));
                  setIdempotencyKey(crypto.randomUUID());
                }}
              />
              <span className="space-y-0.5">
                <span className="block font-medium">
                  {t("importInitialStock")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t("importInitialStockHint")}
                </span>
              </span>
            </label>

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
                disabled={startMutation.isPending || !selectedIntegrationId}
              >
                {startMutation.isPending ? t("starting") : t("start")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t("runStatus")}</span>
              <Badge
                variant={
                  run.status === ImportRunStatus.FAILED
                    ? "destructive"
                    : run.status === ImportRunStatus.COMPLETED
                      ? "default"
                      : "secondary"
                }
              >
                {run.status}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-xs sm:grid-cols-3">
              <div>
                {t("processed")}:{" "}
                <span className="font-semibold">{run.processedOffers}</span>
                {run.totalOffers > 0 ? ` / ${run.totalOffers}` : ""}
              </div>
              <div>
                {t("createdProducts")}:{" "}
                <span className="font-semibold">{run.createdProducts}</span>
              </div>
              <div>
                {t("linkedListings")}:{" "}
                <span className="font-semibold">{run.linkedListings}</span>
              </div>
              <div>
                {t("skipped")}:{" "}
                <span className="font-semibold">{run.skippedOffers}</span>
              </div>
              <div>
                {t("conflicts")}:{" "}
                <span className="font-semibold">{run.conflictCount}</span>
              </div>
              <div>
                {t("failed")}:{" "}
                <span className="font-semibold">{run.failedOffers}</span>
              </div>
            </div>

            {run.errorSummary ? (
              <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
                {run.errorSummary}
              </p>
            ) : null}

            {run.conflicts.length > 0 ? (
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border p-2 text-xs">
                {run.conflicts.map((c, idx) => (
                  <div key={idx} className="border-b pb-1 last:border-b-0">
                    <span className="font-semibold">{c.type}:</span> {c.message}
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
